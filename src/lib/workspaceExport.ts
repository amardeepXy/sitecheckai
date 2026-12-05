import { getLocalTodayIsoDate, type InspectionDetail } from '../types/inspection.ts';

async function assertGoogleApiOk(res: Response, serviceName: string) {
  if (res.ok) return;
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.message || '';
  } catch {
    detail = await res.text();
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `${serviceName} permission expired or missing. Please re-authorize with Google and try again.${detail ? ` (${detail})` : ''}`
    );
  }
  throw new Error(
    `${serviceName} export failed (${res.status})${detail ? `: ${detail}` : ''}`
  );
}

export async function exportInspectionToGoogleSheets(
  inspection: InspectionDetail,
  accessToken: string
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  const sheetTitle = 'Inspection Log';
  const spreadsheetTitle = `SiteCheck AI Log — ${inspection.projectName} (${inspection.inspectionDate})`;

  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: {
        title: spreadsheetTitle,
      },
      sheets: [
        {
          properties: {
            title: sheetTitle,
            gridProperties: {
              frozenRowCount: 1,
            },
          },
        },
      ],
    }),
  });

  await assertGoogleApiOk(createRes, 'Google Sheets');
  const created = (await createRes.json()) as {
    spreadsheetId: string;
    spreadsheetUrl: string;
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  };

  const spreadsheetId = created.spreadsheetId;
  const actualTabTitle = created.sheets?.[0]?.properties?.title || sheetTitle;
  const actualSheetId = created.sheets?.[0]?.properties?.sheetId ?? 0;

  const inspectionCode = `INS-${String(inspection.id).padStart(4, '0')}`;
  const headerRow = [
    'Inspection ID',
    'Date',
    'Site',
    'Timestamp',
    'Issue Title',
    'Severity',
    'Violated Rule',
    'Audio Quote',
    'Remediation',
    'Status',
  ];

  const dataRows = inspection.findings.map((f) => [
    inspectionCode,
    inspection.inspectionDate,
    `${inspection.projectName} — ${inspection.siteLocation}`,
    f.timestamp,
    f.issueTitle,
    f.severity,
    f.violatedRule,
    f.audioTranscriptQuote,
    f.inspectorNotes
      ? `${f.recommendedRemediation} | Inspector Note: ${f.inspectorNotes}`
      : f.recommendedRemediation,
    f.reviewStatus,
  ]);

  const values = [headerRow, ...dataRows];
  const encodedRange = encodeURIComponent(`'${actualTabTitle}'!A1:J${values.length}`);

  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodedRange}?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: `'${actualTabTitle}'!A1:J${values.length}`,
        majorDimension: 'ROWS',
        values,
      }),
    }
  );
  await assertGoogleApiOk(updateRes, 'Google Sheets');

  const formatRequests: Array<Record<string, unknown>> = [
    {
      repeatCell: {
        range: {
          sheetId: actualSheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: 10,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
            textFormat: {
              foregroundColor: { red: 1, green: 1, blue: 1 },
              bold: true,
              fontSize: 10,
            },
            verticalAlignment: 'MIDDLE',
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment)',
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: actualSheetId,
          startRowIndex: 1,
          endRowIndex: Math.max(2, values.length),
          startColumnIndex: 0,
          endColumnIndex: 10,
        },
        cell: {
          userEnteredFormat: {
            wrapStrategy: 'WRAP',
            verticalAlignment: 'TOP',
          },
        },
        fields: 'userEnteredFormat(wrapStrategy,verticalAlignment)',
      },
    },
  ];

  inspection.findings.forEach((f, idx) => {
    const rowIdx = idx + 1;
    let bg = { red: 0.95, green: 0.96, blue: 0.98 };
    let fg = { red: 0.1, green: 0.15, blue: 0.25 };
    if (f.severity === 'Critical') {
      bg = { red: 0.99, green: 0.89, blue: 0.89 };
      fg = { red: 0.72, green: 0.11, blue: 0.11 };
    } else if (f.severity === 'Major') {
      bg = { red: 1.0, green: 0.95, blue: 0.78 };
      fg = { red: 0.71, green: 0.33, blue: 0.04 };
    } else if (f.severity === 'Minor') {
      bg = { red: 0.86, green: 0.92, blue: 0.99 };
      fg = { red: 0.11, green: 0.31, blue: 0.75 };
    } else if (f.severity === 'Compliant') {
      bg = { red: 0.82, green: 0.98, blue: 0.9 };
      fg = { red: 0.02, green: 0.47, blue: 0.34 };
    }

    formatRequests.push({
      repeatCell: {
        range: {
          sheetId: actualSheetId,
          startRowIndex: rowIdx,
          endRowIndex: rowIdx + 1,
          startColumnIndex: 5,
          endColumnIndex: 6,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: bg,
            textFormat: { foregroundColor: fg, bold: true },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    });
  });

  formatRequests.push({
    autoResizeDimensions: {
      dimensions: {
        sheetId: actualSheetId,
        dimension: 'COLUMNS',
        startIndex: 0,
        endIndex: 10,
      },
    },
  });

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests: formatRequests }),
    }
  );

  return {
    spreadsheetId,
    spreadsheetUrl:
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
  };
}

export async function exportInspectionToGoogleDocs(
  inspection: InspectionDetail,
  accessToken: string
): Promise<{
  documentId: string;
  documentUrl: string;
  embeddedThumbnailsCount: number;
}> {
  const title = `SiteCheck AI Compliance Report — ${inspection.projectName} (${inspection.inspectionDate})`;

  const createRes = await fetch('https://docs.googleapis.com/v1/documents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title }),
  });

  await assertGoogleApiOk(createRes, 'Google Docs');
  const doc = (await createRes.json()) as { documentId: string };
  const documentId = doc.documentId;

  const activeFindings = inspection.findings.filter(
    (f) => f.reviewStatus !== 'Dismissed'
  );
  const criticalAndMajor = activeFindings.filter(
    (f) => f.severity === 'Critical' || f.severity === 'Major'
  );
  const minorFindings = activeFindings.filter((f) => f.severity === 'Minor');
  const compliantFindings = activeFindings.filter(
    (f) => f.severity === 'Compliant'
  );
  const dismissedCount = inspection.findings.filter(
    (f) => f.reviewStatus === 'Dismissed'
  ).length;

  const scoreRating =
    inspection.complianceScore >= 85
      ? 'PASS — SATISFACTORY COMPLIANCE'
      : inspection.complianceScore >= 65
      ? 'CONDITIONAL — REMEDIATION REQUIRED'
      : 'ACTION REQUIRED — CRITICAL HAZARDS PRESENT';

  interface SegmentSpec {
    text: string;
    heading?: 'TITLE' | 'HEADING_1' | 'HEADING_2' | 'HEADING_3' | 'NORMAL_TEXT';
    bold?: boolean;
    embedImageUrl?: string | null;
  }

  const inspectionCode = `INS-${String(inspection.id).padStart(4, '0')}`;
  const segments: SegmentSpec[] = [
    { text: 'SITECHECK AI — FIELD COMPLIANCE INSPECTION REPORT\n', heading: 'TITLE' },
    {
      text: `${inspection.projectName} | ${inspection.siteLocation}\n\n`,
      heading: 'HEADING_2',
    },
    { text: '1. Executive Cover Summary\n', heading: 'HEADING_1' },
    {
      text:
        `Inspection ID: ${inspectionCode}\n` +
        `Project Name: ${inspection.projectName}\n` +
        `Site Location: ${inspection.siteLocation}\n` +
        `Inspection Category: ${inspection.category}\n` +
        `Inspector: ${inspection.inspectorName}\n` +
        `Inspection Date: ${inspection.inspectionDate}\n` +
        `Reference Compliance Standard: ${inspection.checklistTitle}\n` +
        `Inspection Status: ${inspection.status}\n\n`,
    },
    { text: '2. Overall Compliance Score & Risk Profile\n', heading: 'HEADING_1' },
    {
      text: `Overall Compliance Score: ${inspection.complianceScore}% (${scoreRating})\n`,
      bold: true,
    },
    {
      text:
        `Critical Hazards (Active): ${activeFindings.filter((f) => f.severity === 'Critical').length}\n` +
        `Major Hazards (Active): ${activeFindings.filter((f) => f.severity === 'Major').length}\n` +
        `Minor Observations (Active): ${minorFindings.length}\n` +
        `Verified Compliant Observations: ${compliantFindings.length}\n` +
        `Dismissed Items: ${dismissedCount}\n\n`,
    },
    { text: '3. Critical & Major Hazard Breakdown\n', heading: 'HEADING_1' },
  ];

  if (criticalAndMajor.length === 0) {
    segments.push({
      text: 'No active Critical or Major hazards remain open for this inspection.\n\n',
    });
  } else {
    for (const f of criticalAndMajor) {
      segments.push({
        text: `[${f.severity.toUpperCase()}] ${f.findingCode} — ${f.issueTitle} (Timestamp ${f.timestamp})\n`,
        heading: 'HEADING_3',
      });
      segments.push({
        text:
          `Verification Status: ${f.reviewStatus}\n` +
          `Violated Rule: ${f.violatedRule}\n` +
          `Visual Evidence: ${f.visualEvidence}\n` +
          `Inspector Audio Quote: "${f.audioTranscriptQuote}"\n` +
          `Required Remediation: ${f.recommendedRemediation}\n` +
          (f.inspectorNotes ? `Inspector Notes: ${f.inspectorNotes}\n` : ''),
      });
      if (f.thumbnailExportUrl && f.thumbnailExportUrl.startsWith('https://')) {
        segments.push({
          text: `Captured Frame Snapshot (${f.timestamp}):\n`,
          bold: true,
        });
        segments.push({
          text: '\n\n',
          embedImageUrl: f.thumbnailExportUrl,
        });
      } else {
        segments.push({ text: '\n' });
      }
    }
  }

  segments.push({
    text: '4. Minor & Compliant Observations\n',
    heading: 'HEADING_1',
  });

  if (minorFindings.length === 0 && compliantFindings.length === 0) {
    segments.push({
      text: 'No additional minor or compliant observations recorded.\n\n',
    });
  } else {
    for (const f of [...minorFindings, ...compliantFindings]) {
      segments.push({
        text:
          `• [${f.severity}] ${f.findingCode} (${f.timestamp}) — ${f.issueTitle} | Rule: ${f.violatedRule} | Status: ${f.reviewStatus}\n` +
          `  Remediation / Note: ${f.recommendedRemediation}${f.inspectorNotes ? ` (${f.inspectorNotes})` : ''}\n`,
      });
      if (f.thumbnailExportUrl && f.thumbnailExportUrl.startsWith('https://')) {
        segments.push({
          text: '\n',
          embedImageUrl: f.thumbnailExportUrl,
        });
      }
    }
    segments.push({ text: '\n' });
  }

  segments.push({ text: '5. Contractor & Client Sign-Off\n', heading: 'HEADING_1' });
  segments.push({
    text:
      'By signing below, both parties acknowledge receipt of this compliance inspection report and agree to the remediation timeline for all verified Critical and Major items.\n\n' +
      'CONTRACTOR REPRESENTATIVE\n' +
      'Printed Name: ________________________________________   Title: ________________________\n' +
      'Signature:    ________________________________________   Date:  ________________________\n\n' +
      'CLIENT / PROPERTY REPRESENTATIVE\n' +
      'Printed Name: ________________________________________   Title: ________________________\n' +
      'Signature:    ________________________________________   Date:  ________________________\n\n' +
      `Lead Field Inspector: ${inspection.inspectorName}   |   Report Generated: ${getLocalTodayIsoDate()}\n`,
  });

  const fullText = segments.map((s) => s.text).join('');
  const requests: Array<Record<string, unknown>> = [
    {
      insertText: {
        location: { index: 1 },
        text: fullText,
      },
    },
  ];

  const imagePlacements: Array<{ index: number; uri: string }> = [];

  let cursor = 1;
  for (const seg of segments) {
    const start = cursor;
    const end = cursor + seg.text.length;
    if (seg.heading) {
      requests.push({
        updateParagraphStyle: {
          range: { startIndex: start, endIndex: end },
          paragraphStyle: {
            namedStyleType: seg.heading,
          },
          fields: 'namedStyleType',
        },
      });
    }
    if (seg.bold && end - 1 > start) {
      requests.push({
        updateTextStyle: {
          range: { startIndex: start, endIndex: end - 1 },
          textStyle: {
            bold: true,
          },
          fields: 'bold',
        },
      });
    }
    if (seg.embedImageUrl) {
      imagePlacements.push({ index: start, uri: seg.embedImageUrl });
    }
    cursor = end;
  }

  // Primary batchUpdate: write all structured report text and styles
  const batchRes = await fetch(
    `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ requests }),
    }
  );
  await assertGoogleApiOk(batchRes, 'Google Docs');

  // Secondary batchUpdate: insert captured frame thumbnails in reverse index order
  let embeddedThumbnailsCount = 0;
  if (imagePlacements.length > 0) {
    const descending = [...imagePlacements].sort((a, b) => b.index - a.index);
    const imageRequests = descending.map((item) => ({
      insertInlineImage: {
        location: { index: item.index },
        uri: item.uri,
        objectSize: {
          width: { magnitude: 300, unit: 'PT' },
          height: { magnitude: 169, unit: 'PT' },
        },
      },
    }));

    try {
      const imgRes = await fetch(
        `https://docs.googleapis.com/v1/documents/${documentId}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ requests: imageRequests }),
        }
      );
      if (imgRes.ok) {
        embeddedThumbnailsCount = imageRequests.length;
      }
    } catch {
      // Keep the successfully created text report even if remote image fetch is blocked
    }
  }

  return {
    documentId,
    documentUrl: `https://docs.google.com/document/d/${documentId}/edit`,
    embeddedThumbnailsCount,
  };
}
