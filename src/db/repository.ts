import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { findings, inspections, users } from './schema.ts';
import {
  computeComplianceScore,
  parseTimestampToSeconds,
  type ComplianceRule,
  type FindingRecord,
  type FindingSeverity,
  type InspectionCategory,
  type InspectionDetail,
  type InspectionStatus,
  type InspectionSummary,
  type ReviewStatus,
  type TranscriptSegment,
} from '../types/inspection.ts';
import { normalizeBuildingDefectRuleMapping } from '../data/defaultChecklists.ts';

function sanitizeDbError(action: string, error: unknown): Error {
  console.error(`Database operation failed (${action}):`, error);
  return new Error(`Database error while attempting to ${action}. Please try again.`, {
    cause: error,
  });
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null
) {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    throw sanitizeDbError('synchronize user profile', error);
  }
}

export interface CreateInspectionInput {
  userId: number;
  projectName: string;
  siteLocation: string;
  inspectorName: string;
  inspectionDate: string;
  category: InspectionCategory;
  checklistTitle: string;
  complianceRules: ComplianceRule[];
  videoFilename: string | null;
  videoMimeType: string | null;
  videoPath: string | null;
  transcript: TranscriptSegment[];
  findings: Array<{
    findingCode: string;
    timestamp: string;
    timestampSeconds?: number;
    issueTitle: string;
    severity: FindingSeverity;
    visualEvidence: string;
    audioTranscriptQuote: string;
    violatedRule: string;
    recommendedRemediation: string;
    reviewStatus?: ReviewStatus;
    inspectorNotes?: string;
    thumbnailDataUrl?: string | null;
  }>;
}

export type ThumbnailUrlBuilder = (
  findingId: number,
  hasThumbnail: boolean
) => string | null;

function mapFindingRow(
  row: typeof findings.$inferSelect,
  buildThumbnailUrl?: ThumbnailUrlBuilder
): FindingRecord {
  const hasThumb = Boolean(row.thumbnailDataUrl);
  return {
    id: row.id,
    inspectionId: row.inspectionId,
    findingCode: row.findingCode,
    timestamp: row.timestamp,
    timestampSeconds: row.timestampSeconds,
    issueTitle: row.issueTitle,
    severity: row.severity as FindingSeverity,
    visualEvidence: row.visualEvidence,
    audioTranscriptQuote: row.audioTranscriptQuote,
    violatedRule: row.violatedRule,
    recommendedRemediation: row.recommendedRemediation,
    reviewStatus: row.reviewStatus as ReviewStatus,
    inspectorNotes: row.inspectorNotes,
    thumbnailDataUrl: row.thumbnailDataUrl ?? null,
    thumbnailExportUrl: buildThumbnailUrl ? buildThumbnailUrl(row.id, hasThumb) : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function createInspectionWithFindings(
  input: CreateInspectionInput,
  buildMediaUrl: (videoPath: string | null) => string | null,
  buildThumbnailUrl?: ThumbnailUrlBuilder
): Promise<InspectionDetail> {
  try {
    const normalizedFindings = input.findings.map((f, idx) => ({
      findingCode: f.findingCode || `FND-${String(idx + 1).padStart(3, '0')}`,
      timestamp: f.timestamp || '00:00',
      timestampSeconds:
        typeof f.timestampSeconds === 'number' && !Number.isNaN(f.timestampSeconds)
          ? Math.max(0, Math.floor(f.timestampSeconds))
          : parseTimestampToSeconds(f.timestamp || '00:00'),
      issueTitle: f.issueTitle,
      severity: f.severity,
      visualEvidence: f.visualEvidence,
      audioTranscriptQuote: f.audioTranscriptQuote,
      violatedRule: normalizeBuildingDefectRuleMapping({
        issueTitle: f.issueTitle,
        visualEvidence: f.visualEvidence,
        violatedRule: f.violatedRule,
        recommendedRemediation: f.recommendedRemediation,
      }),
      recommendedRemediation: f.recommendedRemediation,
      reviewStatus: (f.reviewStatus ??
        (f.severity === 'Compliant' ? 'Verified' : 'Pending')) as ReviewStatus,
      inspectorNotes: f.inspectorNotes ?? '',
      thumbnailDataUrl: f.thumbnailDataUrl ?? null,
    }));

    const initialScore = computeComplianceScore(
      normalizedFindings.map((f) => ({
        severity: f.severity,
        reviewStatus: f.reviewStatus,
      }))
    );

    const [createdInspection] = await db
      .insert(inspections)
      .values({
        userId: input.userId,
        projectName: input.projectName,
        siteLocation: input.siteLocation,
        inspectorName: input.inspectorName,
        inspectionDate: input.inspectionDate,
        category: input.category,
        checklistTitle: input.checklistTitle,
        complianceRulesJson: input.complianceRules,
        videoFilename: input.videoFilename,
        videoMimeType: input.videoMimeType,
        videoPath: input.videoPath,
        transcriptJson: input.transcript,
        complianceScore: initialScore,
        status: 'In Review',
      })
      .returning();

    let insertedFindings: (typeof findings.$inferSelect)[] = [];
    if (normalizedFindings.length > 0) {
      insertedFindings = await db
        .insert(findings)
        .values(
          normalizedFindings.map((f) => ({
            inspectionId: createdInspection.id,
            findingCode: f.findingCode,
            timestamp: f.timestamp,
            timestampSeconds: f.timestampSeconds,
            issueTitle: f.issueTitle,
            severity: f.severity,
            visualEvidence: f.visualEvidence,
            audioTranscriptQuote: f.audioTranscriptQuote,
            violatedRule: f.violatedRule,
            recommendedRemediation: f.recommendedRemediation,
            reviewStatus: f.reviewStatus,
            inspectorNotes: f.inspectorNotes,
            thumbnailDataUrl: f.thumbnailDataUrl,
          }))
        )
        .returning();
    }

    return {
      id: createdInspection.id,
      projectName: createdInspection.projectName,
      siteLocation: createdInspection.siteLocation,
      inspectorName: createdInspection.inspectorName,
      inspectionDate: createdInspection.inspectionDate,
      category: createdInspection.category as InspectionCategory,
      checklistTitle: createdInspection.checklistTitle,
      complianceRules: createdInspection.complianceRulesJson ?? [],
      videoFilename: createdInspection.videoFilename,
      videoMimeType: createdInspection.videoMimeType,
      mediaUrl: buildMediaUrl(createdInspection.videoPath),
      transcript: createdInspection.transcriptJson ?? [],
      complianceScore: createdInspection.complianceScore,
      status: createdInspection.status as InspectionStatus,
      sheetUrl: createdInspection.sheetUrl,
      docUrl: createdInspection.docUrl,
      createdAt: createdInspection.createdAt.toISOString(),
      updatedAt: createdInspection.updatedAt.toISOString(),
      findings: insertedFindings
        .sort((a, b) => a.timestampSeconds - b.timestampSeconds)
        .map((row) => mapFindingRow(row, buildThumbnailUrl)),
    };
  } catch (error) {
    throw sanitizeDbError('save inspection record', error);
  }
}

export async function listInspectionsByUser(
  userId: number
): Promise<InspectionSummary[]> {
  try {
    const userInspections = await db
      .select()
      .from(inspections)
      .where(eq(inspections.userId, userId))
      .orderBy(desc(inspections.createdAt));

    if (userInspections.length === 0) {
      return [];
    }

    const allFindings = await db
      .select({
        inspectionId: findings.inspectionId,
        severity: findings.severity,
        reviewStatus: findings.reviewStatus,
      })
      .from(findings)
      .innerJoin(inspections, eq(findings.inspectionId, inspections.id))
      .where(eq(inspections.userId, userId));

    const countsByInspection = new Map<
      number,
      { critical: number; major: number; minor: number; compliant: number; total: number }
    >();

    const findingsByInspection = new Map<
      number,
      Array<{ severity: FindingSeverity; reviewStatus: ReviewStatus }>
    >();

    for (const f of allFindings) {
      const list = findingsByInspection.get(f.inspectionId) ?? [];
      list.push({
        severity: f.severity as FindingSeverity,
        reviewStatus: f.reviewStatus as ReviewStatus,
      });
      findingsByInspection.set(f.inspectionId, list);

      if (f.reviewStatus === 'Dismissed') continue;
      const entry = countsByInspection.get(f.inspectionId) ?? {
        critical: 0,
        major: 0,
        minor: 0,
        compliant: 0,
        total: 0,
      };
      entry.total += 1;
      if (f.severity === 'Critical') entry.critical += 1;
      else if (f.severity === 'Major') entry.major += 1;
      else if (f.severity === 'Minor') entry.minor += 1;
      else if (f.severity === 'Compliant') entry.compliant += 1;
      countsByInspection.set(f.inspectionId, entry);
    }

    return Promise.all(
      userInspections.map(async (row) => {
        const inspFindings = findingsByInspection.get(row.id) ?? [];
        const computedScore = computeComplianceScore(inspFindings);
        if (row.complianceScore !== computedScore) {
          await db
            .update(inspections)
            .set({ complianceScore: computedScore })
            .where(eq(inspections.id, row.id))
            .catch(() => {});
        }
        return {
          id: row.id,
          projectName: row.projectName,
          siteLocation: row.siteLocation,
          inspectorName: row.inspectorName,
          inspectionDate: row.inspectionDate,
          category: row.category as InspectionCategory,
          checklistTitle: row.checklistTitle,
          complianceScore: computedScore,
          status: row.status as InspectionStatus,
          videoFilename: row.videoFilename,
          sheetUrl: row.sheetUrl,
          docUrl: row.docUrl,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          findingCounts: countsByInspection.get(row.id) ?? {
            critical: 0,
            major: 0,
            minor: 0,
            compliant: 0,
            total: 0,
          },
        };
      })
    );
  } catch (error) {
    throw sanitizeDbError('load inspections', error);
  }
}

export async function getInspectionWithFindings(
  inspectionId: number,
  userId: number,
  buildMediaUrl: (videoPath: string | null) => string | null,
  buildThumbnailUrl?: ThumbnailUrlBuilder
): Promise<InspectionDetail | null> {
  try {
    const [row] = await db
      .select()
      .from(inspections)
      .where(
        and(eq(inspections.id, inspectionId), eq(inspections.userId, userId))
      );

    if (!row) return null;

    const inspectionFindings = await db
      .select()
      .from(findings)
      .where(eq(findings.inspectionId, row.id))
      .orderBy(asc(findings.timestampSeconds), asc(findings.id));

    const computedScore = computeComplianceScore(
      inspectionFindings.map((f) => ({
        severity: f.severity as FindingSeverity,
        reviewStatus: f.reviewStatus as ReviewStatus,
      }))
    );

    if (row.complianceScore !== computedScore) {
      await db
        .update(inspections)
        .set({ complianceScore: computedScore })
        .where(eq(inspections.id, row.id))
        .catch(() => {});
    }

    const normalizedRows = await Promise.all(
      inspectionFindings.map(async (f) => {
        const correctedRule = normalizeBuildingDefectRuleMapping({
          issueTitle: f.issueTitle,
          visualEvidence: f.visualEvidence,
          violatedRule: f.violatedRule,
          recommendedRemediation: f.recommendedRemediation,
        });
        if (correctedRule && correctedRule !== f.violatedRule) {
          await db
            .update(findings)
            .set({ violatedRule: correctedRule })
            .where(eq(findings.id, f.id))
            .catch(() => {});
          return { ...f, violatedRule: correctedRule };
        }
        return f;
      })
    );

    return {
      id: row.id,
      projectName: row.projectName,
      siteLocation: row.siteLocation,
      inspectorName: row.inspectorName,
      inspectionDate: row.inspectionDate,
      category: row.category as InspectionCategory,
      checklistTitle: row.checklistTitle,
      complianceRules: row.complianceRulesJson ?? [],
      videoFilename: row.videoFilename,
      videoMimeType: row.videoMimeType,
      mediaUrl: buildMediaUrl(row.videoPath),
      transcript: row.transcriptJson ?? [],
      complianceScore: computedScore,
      status: row.status as InspectionStatus,
      sheetUrl: row.sheetUrl,
      docUrl: row.docUrl,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      findings: normalizedRows.map((f) => mapFindingRow(f, buildThumbnailUrl)),
    };
  } catch (error) {
    throw sanitizeDbError('load inspection details', error);
  }
}

export async function getFindingThumbnailById(
  findingId: number
): Promise<string | null> {
  try {
    const [row] = await db
      .select({ thumbnailDataUrl: findings.thumbnailDataUrl })
      .from(findings)
      .where(eq(findings.id, findingId));
    return row?.thumbnailDataUrl ?? null;
  } catch (error) {
    throw sanitizeDbError('load finding thumbnail', error);
  }
}

export async function updateInspectionRecord(
  inspectionId: number,
  userId: number,
  updates: Partial<{
    status: InspectionStatus;
    sheetUrl: string | null;
    docUrl: string | null;
    projectName: string;
    siteLocation: string;
    inspectorName: string;
  }>
) {
  try {
    const [updated] = await db
      .update(inspections)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(
        and(eq(inspections.id, inspectionId), eq(inspections.userId, userId))
      )
      .returning();

    return updated ?? null;
  } catch (error) {
    throw sanitizeDbError('update inspection record', error);
  }
}

export async function deleteInspectionRecord(
  inspectionId: number,
  userId: number
): Promise<{ deleted: boolean; videoPath: string | null }> {
  try {
    const [deleted] = await db
      .delete(inspections)
      .where(
        and(eq(inspections.id, inspectionId), eq(inspections.userId, userId))
      )
      .returning({ id: inspections.id, videoPath: inspections.videoPath });

    return {
      deleted: Boolean(deleted),
      videoPath: deleted?.videoPath ?? null,
    };
  } catch (error) {
    throw sanitizeDbError('delete inspection record', error);
  }
}

async function recalculateAndPersistScore(inspectionId: number): Promise<number> {
  const rows = await db
    .select({
      severity: findings.severity,
      reviewStatus: findings.reviewStatus,
    })
    .from(findings)
    .where(eq(findings.inspectionId, inspectionId));

  const newScore = computeComplianceScore(
    rows.map((r) => ({
      severity: r.severity as FindingSeverity,
      reviewStatus: r.reviewStatus as ReviewStatus,
    }))
  );

  await db
    .update(inspections)
    .set({
      complianceScore: newScore,
      updatedAt: new Date(),
    })
    .where(eq(inspections.id, inspectionId));

  return newScore;
}

export async function createManualFindingRecord(
  inspectionId: number,
  userId: number,
  payload: {
    timestamp: string;
    issueTitle: string;
    severity: FindingSeverity;
    visualEvidence: string;
    audioTranscriptQuote: string;
    violatedRule: string;
    recommendedRemediation: string;
    inspectorNotes: string;
    thumbnailDataUrl?: string | null;
  },
  buildThumbnailUrl?: ThumbnailUrlBuilder
): Promise<{ finding: FindingRecord; complianceScore: number } | null> {
  try {
    const [owned] = await db
      .select({ id: inspections.id })
      .from(inspections)
      .where(
        and(eq(inspections.id, inspectionId), eq(inspections.userId, userId))
      );

    if (!owned) return null;

    const existing = await db
      .select({ id: findings.id })
      .from(findings)
      .where(eq(findings.inspectionId, inspectionId));

    const findingCode = `FND-${String(existing.length + 1).padStart(3, '0')}`;

    const [created] = await db
      .insert(findings)
      .values({
        inspectionId,
        findingCode,
        timestamp: payload.timestamp,
        timestampSeconds: parseTimestampToSeconds(payload.timestamp),
        issueTitle: payload.issueTitle,
        severity: payload.severity,
        visualEvidence: payload.visualEvidence,
        audioTranscriptQuote: payload.audioTranscriptQuote,
        violatedRule: payload.violatedRule,
        recommendedRemediation: payload.recommendedRemediation,
        reviewStatus: 'Verified',
        inspectorNotes: payload.inspectorNotes,
        thumbnailDataUrl: payload.thumbnailDataUrl ?? null,
      })
      .returning();

    const complianceScore = await recalculateAndPersistScore(inspectionId);
    return {
      finding: mapFindingRow(created, buildThumbnailUrl),
      complianceScore,
    };
  } catch (error) {
    throw sanitizeDbError('add inspection finding', error);
  }
}

export async function updateFindingRecord(
  findingId: number,
  userId: number,
  updates: Partial<{
    issueTitle: string;
    severity: FindingSeverity;
    visualEvidence: string;
    audioTranscriptQuote: string;
    violatedRule: string;
    recommendedRemediation: string;
    reviewStatus: ReviewStatus;
    inspectorNotes: string;
    thumbnailDataUrl: string | null;
  }>,
  buildThumbnailUrl?: ThumbnailUrlBuilder
): Promise<{ finding: FindingRecord; complianceScore: number } | null> {
  try {
    const [existing] = await db
      .select({
        findingId: findings.id,
        inspectionId: findings.inspectionId,
      })
      .from(findings)
      .innerJoin(inspections, eq(findings.inspectionId, inspections.id))
      .where(and(eq(findings.id, findingId), eq(inspections.userId, userId)));

    if (!existing) return null;

    const [updated] = await db
      .update(findings)
      .set(updates)
      .where(eq(findings.id, findingId))
      .returning();

    const complianceScore = await recalculateAndPersistScore(
      existing.inspectionId
    );

    return {
      finding: mapFindingRow(updated, buildThumbnailUrl),
      complianceScore,
    };
  } catch (error) {
    throw sanitizeDbError('update finding record', error);
  }
}

export async function deleteFindingRecord(
  findingId: number,
  userId: number
): Promise<{ deleted: boolean; complianceScore: number } | null> {
  try {
    const [existing] = await db
      .select({
        findingId: findings.id,
        inspectionId: findings.inspectionId,
      })
      .from(findings)
      .innerJoin(inspections, eq(findings.inspectionId, inspections.id))
      .where(and(eq(findings.id, findingId), eq(inspections.userId, userId)));

    if (!existing) return null;

    await db.delete(findings).where(eq(findings.id, findingId));
    const complianceScore = await recalculateAndPersistScore(
      existing.inspectionId
    );

    return {
      deleted: true,
      complianceScore,
    };
  } catch (error) {
    throw sanitizeDbError('delete finding record', error);
  }
}

export async function updateInspectionTranscriptAndQuotes(
  inspectionId: number,
  userId: number,
  translatedTranscript: TranscriptSegment[],
  translatedQuotes: Array<{ findingId: number; audioTranscriptQuote: string }>,
  buildMediaUrl: (videoPath: string | null) => string | null,
  buildThumbnailUrl?: ThumbnailUrlBuilder
): Promise<InspectionDetail | null> {
  try {
    const [owned] = await db
      .select({ id: inspections.id })
      .from(inspections)
      .where(
        and(eq(inspections.id, inspectionId), eq(inspections.userId, userId))
      );

    if (!owned) return null;

    await db
      .update(inspections)
      .set({
        transcriptJson: translatedTranscript,
        updatedAt: new Date(),
      })
      .where(eq(inspections.id, inspectionId));

    for (const item of translatedQuotes) {
      if (!item.audioTranscriptQuote.trim()) continue;
      await db
        .update(findings)
        .set({ audioTranscriptQuote: item.audioTranscriptQuote.trim() })
        .where(
          and(
            eq(findings.id, item.findingId),
            eq(findings.inspectionId, inspectionId)
          )
        );
    }

    return getInspectionWithFindings(
      inspectionId,
      userId,
      buildMediaUrl,
      buildThumbnailUrl
    );
  } catch (error) {
    throw sanitizeDbError('normalize transcript language', error);
  }
}
