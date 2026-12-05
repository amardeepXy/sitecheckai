import { relations } from 'drizzle-orm';
import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  ComplianceRule,
  TranscriptSegment,
} from '../types/inspection.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const inspections = pgTable('inspections', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  projectName: text('project_name').notNull(),
  siteLocation: text('site_location').notNull(),
  inspectorName: text('inspector_name').notNull(),
  inspectionDate: text('inspection_date').notNull(),
  category: text('category').notNull(),
  checklistTitle: text('checklist_title').notNull(),
  complianceRulesJson: jsonb('compliance_rules_json')
    .$type<ComplianceRule[]>()
    .notNull()
    .default([]),
  videoFilename: text('video_filename'),
  videoMimeType: text('video_mime_type'),
  videoPath: text('video_path'),
  transcriptJson: jsonb('transcript_json')
    .$type<TranscriptSegment[]>()
    .notNull()
    .default([]),
  complianceScore: integer('compliance_score').notNull().default(100),
  status: text('status').notNull().default('In Review'),
  sheetUrl: text('sheet_url'),
  docUrl: text('doc_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const findings = pgTable('findings', {
  id: serial('id').primaryKey(),
  inspectionId: integer('inspection_id')
    .references(() => inspections.id, { onDelete: 'cascade' })
    .notNull(),
  findingCode: text('finding_code').notNull(),
  timestamp: text('timestamp').notNull(),
  timestampSeconds: integer('timestamp_seconds').notNull().default(0),
  issueTitle: text('issue_title').notNull(),
  severity: text('severity').notNull(),
  visualEvidence: text('visual_evidence').notNull(),
  audioTranscriptQuote: text('audio_transcript_quote').notNull(),
  violatedRule: text('violated_rule').notNull(),
  recommendedRemediation: text('recommended_remediation').notNull(),
  reviewStatus: text('review_status').notNull().default('Pending'),
  inspectorNotes: text('inspector_notes').notNull().default(''),
  thumbnailDataUrl: text('thumbnail_data_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  inspections: many(inspections),
}));

export const inspectionsRelations = relations(inspections, ({ one, many }) => ({
  owner: one(users, {
    fields: [inspections.userId],
    references: [users.id],
  }),
  findings: many(findings),
}));

export const findingsRelations = relations(findings, ({ one }) => ({
  inspection: one(inspections, {
    fields: [findings.inspectionId],
    references: [inspections.id],
  }),
}));
