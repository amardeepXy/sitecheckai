import zlib from 'node:zlib';
import {
  DEFAULT_OSHA_CHECKLIST_TITLE,
  getDefaultRulesForCategory,
} from './defaultChecklists.ts';
import {
  getLocalTodayIsoDate,
  type ComplianceRule,
  type FindingSeverity,
  type InspectionCategory,
  type TranscriptSegment,
} from '../types/inspection.ts';

function crc32(buf: Buffer): number {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  }
  return (c ^ -1) >>> 0;
}

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

type DiagnosticSceneStyle =
  | 'panel'
  | 'egress'
  | 'cord'
  | 'extinguisher'
  | 'flammable'
  | 'signage'
  | 'guardrail'
  | 'scaffold'
  | 'stairway';

/**
 * Generates a realistic high-contrast 320x180 PNG diagnostic frame snapshot
 * (valid image/png data URL compatible with both browser <img> and Google Docs insertInlineImage).
 */
function buildSampleFramePngDataUrl(
  accentRgb: [number, number, number],
  sceneStyle: DiagnosticSceneStyle
): string {
  const width = 320;
  const height = 180;
  const raw = Buffer.alloc(height * (width * 4 + 1));

  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      // Base industrial room gradient
      let r = 24 + Math.floor((y / height) * 18);
      let g = 33 + Math.floor((y / height) * 20);
      let b = 48 + Math.floor((y / height) * 22);

      // Subtle architectural perspective grid lines
      if (x % 40 === 0 || y % 36 === 0) {
        r += 8;
        g += 10;
        b += 14;
      }

      if (sceneStyle === 'panel') {
        if (x >= 95 && x <= 225 && y >= 24 && y <= 156) {
          r = 51; g = 65; b = 85;
          if (x >= 112 && x <= 208 && y >= 40 && y <= 140) {
            r = 15; g = 23; b = 42;
            if (x >= 132 && x <= 188 && y >= 54 && y <= 126 && (y - 54) % 12 < 7) {
              r = 71; g = 85; b = 105;
            }
            if (
              x >= 124 && x <= 196 && y >= 48 && y <= 132 &&
              (x <= 126 || x >= 194 || y <= 50 || y >= 130)
            ) {
              [r, g, b] = accentRgb;
            }
          }
        }
      } else if (sceneStyle === 'egress') {
        if (x >= 115 && x <= 205 && y >= 20 && y <= 160) {
          r = 42; g = 55; b = 74;
        }
        if (x >= 140 && x <= 180 && y >= 26 && y <= 38) {
          r = 220; g = 38; b = 38;
        }
        if (x >= 122 && x <= 198 && y >= 96 && y <= 158) {
          r = 120; g = 88; b = 52;
          if (x <= 124 || x >= 196 || y <= 98 || y >= 156) {
            [r, g, b] = accentRgb;
          }
        }
      } else if (sceneStyle === 'cord') {
        if (y >= 115) {
          r = 58; g = 68; b = 82;
        }
        const dy = y - 138;
        const wave = Math.sin(x * 0.045) * 14;
        if (Math.abs(dy - wave) < 4.5 && x >= 36 && x <= 284) {
          r = 234; g = 179; b = 8;
        }
        if (
          x >= 80 && x <= 240 && y >= 112 && y <= 162 &&
          (x <= 82 || x >= 238 || y <= 114 || y >= 160)
        ) {
          [r, g, b] = accentRgb;
        }
      } else if (sceneStyle === 'flammable') {
        // Two 55-gallon solvent drums outside cabinet near electrical panel
        if (y >= 128) {
          r = 50; g = 58; b = 72;
        }
        if ((x >= 88 && x <= 146 && y >= 54 && y <= 148) || (x >= 158 && x <= 216 && y >= 58 && y <= 148)) {
          r = 153; g = 27; b = 27;
          if (y === 82 || y === 116) {
            r = 245; g = 158; b = 11;
          }
        }
        if (
          x >= 78 && x <= 226 && y >= 46 && y <= 154 &&
          (x <= 80 || x >= 224 || y <= 48 || y >= 152)
        ) {
          [r, g, b] = accentRgb;
        }
      } else if (sceneStyle === 'signage') {
        // Dimmed hallway overhead sign fixture
        if (x >= 108 && x <= 212 && y >= 32 && y <= 68) {
          r = 68; g = 34; b = 34;
          if (x >= 122 && x <= 198 && y >= 42 && y <= 58) {
            r = 140; g = 45; b = 45;
          }
        }
        if (
          x >= 100 && x <= 220 && y >= 26 && y <= 76 &&
          (x <= 102 || x >= 218 || y <= 28 || y >= 74)
        ) {
          [r, g, b] = accentRgb;
        }
      } else if (sceneStyle === 'guardrail') {
        // Open concrete floor slab edge overlooking exterior void
        if (y >= 118) {
          r = 71; g = 85; b = 105;
        }
        // Left upright post only (missing horizontal toprail/midrail)
        if (x >= 56 && x <= 68 && y >= 42 && y <= 122) {
          r = 202; g = 138; b = 4;
        }
        if (x >= 252 && x <= 264 && y >= 42 && y <= 122) {
          r = 202; g = 138; b = 4;
        }
        if (
          x >= 68 && x <= 252 && y >= 46 && y <= 116 &&
          (x <= 70 || x >= 250 || y <= 48 || y >= 114)
        ) {
          [r, g, b] = accentRgb;
        }
      } else if (sceneStyle === 'scaffold') {
        // Steel scaffolding frame with partial deck planking gap
        if ((x >= 72 && x <= 80) || (x >= 240 && x <= 248)) {
          if (y >= 24 && y <= 162) {
            r = 148; g = 163; b = 184;
          }
        }
        if (y >= 98 && y <= 114 && x >= 74 && x <= 168) {
          r = 146; g = 102; b = 60;
        }
        // Highlighted missing plank & toeboard gap
        if (
          x >= 168 && x <= 244 && y >= 86 && y <= 124 &&
          (x <= 170 || x >= 242 || y <= 88 || y >= 122)
        ) {
          [r, g, b] = accentRgb;
        }
      } else if (sceneStyle === 'stairway') {
        // Steel stairway steps + anchored handrail
        for (let step = 0; step < 5; step++) {
          const sx = 64 + step * 36;
          const sy = 144 - step * 18;
          if (x >= sx && x <= sx + 44 && y >= sy && y <= sy + 12) {
            r = 100; g = 116; b = 139;
          }
        }
        const railY = 106 - Math.floor((x - 64) * 0.48);
        if (x >= 64 && x <= 256 && Math.abs(y - railY) <= 3) {
          r = 226; g = 232; b = 240;
        }
        if (
          x >= 56 && x <= 264 && y >= 24 && y <= 156 &&
          (x <= 58 || x >= 262 || y <= 26 || y >= 154)
        ) {
          [r, g, b] = accentRgb;
        }
      } else {
        // Wall-mounted fire extinguisher + green verified frame
        if (x >= 142 && x <= 178 && y >= 48 && y <= 142) {
          r = 185; g = 28; b = 28;
        }
        if (x >= 150 && x <= 170 && y >= 34 && y <= 48) {
          r = 148; g = 163; b = 184;
        }
        if (
          x >= 124 && x <= 196 && y >= 28 && y <= 152 &&
          (x <= 126 || x >= 194 || y <= 30 || y >= 150)
        ) {
          [r, g, b] = accentRgb;
        }
      }

      // Top-left camera marker square
      if (x >= 12 && x <= 20 && y >= 12 && y <= 20) {
        [r, g, b] = accentRgb;
      }

      // Crisp bottom severity ribbon
      if (y >= height - 6) {
        [r, g, b] = accentRgb;
      }

      const off = rowStart + 1 + x * 4;
      raw[off] = r;
      raw[off + 1] = g;
      raw[off + 2] = b;
      raw[off + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw, { level: 6 });

  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);

  return `data:image/png;base64,${png.toString('base64')}`;
}

export interface SampleWalkthroughPayload {
  projectName: string;
  siteLocation: string;
  inspectorName: string;
  inspectionDate: string;
  category: InspectionCategory;
  checklistTitle: string;
  videoFilename: string;
  complianceRules: ComplianceRule[];
  transcript: TranscriptSegment[];
  findings: Array<{
    findingCode: string;
    timestamp: string;
    timestampSeconds: number;
    issueTitle: string;
    severity: FindingSeverity;
    visualEvidence: string;
    audioTranscriptQuote: string;
    violatedRule: string;
    recommendedRemediation: string;
    reviewStatus: 'Pending' | 'Verified' | 'Dismissed';
    inspectorNotes: string;
    thumbnailDataUrl: string;
  }>;
}

interface SampleScenarioTemplate {
  projectName: string;
  siteLocation: string;
  category: InspectionCategory;
  videoFilename: string;
  transcript: TranscriptSegment[];
  findings: Array<
    Omit<SampleWalkthroughPayload['findings'][number], 'thumbnailDataUrl'> & {
      accentRgb: [number, number, number];
      sceneStyle: DiagnosticSceneStyle;
    }
  >;
}

const SAMPLE_SCENARIOS: SampleScenarioTemplate[] = [
  {
    projectName: 'Riverside Commercial Annex — East Electrical & Fire Corridor',
    siteLocation: '1420 Industrial Pkwy, Bldg C, Portland OR',
    category: 'Electrical',
    videoFilename: 'sample-riverside-electrical-walkthrough.mp4',
    transcript: [
      {
        timestamp: '00:08',
        seconds: 8,
        speaker: 'Inspector',
        text: 'Starting walkthrough in Building C East Electrical Room. Main distribution panel MDP-2 is straight ahead.',
      },
      {
        timestamp: '00:18',
        seconds: 18,
        speaker: 'Inspector',
        text: 'Hold on — dead-front cover on panel MDP-2 is unbolted and missing two breaker slot blanks, leaving live 277-volt busbars exposed.',
      },
      {
        timestamp: '00:42',
        seconds: 42,
        speaker: 'Inspector',
        text: 'Moving past the panel clearance zone toward the east egress corridor. Several drywall pallets are stacked directly in front of the fire exit door.',
      },
      {
        timestamp: '01:07',
        seconds: 67,
        speaker: 'Inspector',
        text: 'Down the service hallway, temporary yellow extension cord runs across the main walkway without a bevel cable ramp or overhead hooks.',
      },
      {
        timestamp: '01:28',
        seconds: 88,
        speaker: 'Inspector',
        text: 'Checking the ABC fire extinguisher mounted by stairwell C. Gauge needle is in the green zone, pin is intact, and monthly tag is initialed for this month.',
      },
    ],
    findings: [
      {
        findingCode: 'FND-001',
        timestamp: '00:18',
        timestampSeconds: 18,
        issueTitle: 'Exposed live busbars on distribution panel MDP-2',
        severity: 'Critical',
        visualEvidence:
          'Main electrical distribution cabinet MDP-2 has an unsecured dead-front cover with two open breaker slots exposing energized internal conductors.',
        audioTranscriptQuote:
          'Dead-front cover on panel MDP-2 is unbolted and missing two breaker slot blanks, leaving live 277-volt busbars exposed.',
        violatedRule: 'OSHA-1926.405(b) — Electrical Panel Enclosure & Cover Integrity',
        recommendedRemediation:
          'Immediately de-energize circuit if required, install UL-listed breaker filler plates, bolt dead-front cover securely, and restrict access until verified by a licensed electrician.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [220, 38, 38],
        sceneStyle: 'panel',
      },
      {
        findingCode: 'FND-002',
        timestamp: '00:42',
        timestampSeconds: 42,
        issueTitle: 'Stacked materials obstructing East Corridor fire exit',
        severity: 'Major',
        visualEvidence:
          'Three stacked drywall pallets and packaging cartons block approximately 70% of the egress doorway width directly beneath the illuminated EXIT sign.',
        audioTranscriptQuote:
          'Several drywall pallets are stacked directly in front of the fire exit door.',
        violatedRule: 'NFPA-101-7.1.10 — Egress Corridors & Exit Door Clearance',
        recommendedRemediation:
          'Relocate all pallets and staging materials to the designated loading bay immediately and maintain a minimum 36-inch unobstructed path to the exit door.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [217, 119, 6],
        sceneStyle: 'egress',
      },
      {
        findingCode: 'FND-003',
        timestamp: '01:07',
        timestampSeconds: 67,
        issueTitle: 'Unprotected temporary extension cord crossing main walkway',
        severity: 'Minor',
        visualEvidence:
          'A 12-gauge yellow temporary power cord lies loosely across the concrete foot-traffic corridor with no floor cable protector or overhead S-hooks.',
        audioTranscriptQuote:
          'Temporary yellow extension cord runs across the main walkway without a bevel cable ramp or overhead hooks.',
        violatedRule: 'OSHA-1926.25(a) — Housekeeping & Trip Hazard Prevention',
        recommendedRemediation:
          'Elevate the temporary power cord overhead using insulated J-hooks at least 7 feet above floor level, or cover with a high-visibility beveled cable ramp.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [37, 99, 235],
        sceneStyle: 'cord',
      },
      {
        findingCode: 'FND-004',
        timestamp: '01:28',
        timestampSeconds: 88,
        issueTitle: 'Stairwell C fire extinguisher mounted, pressurized, and tagged',
        severity: 'Compliant',
        visualEvidence:
          '10-lb ABC dry chemical fire extinguisher is securely bracket-mounted at compliant height, fully unobstructed, pressure gauge centered in green, with current monthly inspection tag.',
        audioTranscriptQuote:
          'Gauge needle is in the green zone, pin is intact, and monthly tag is initialed for this month.',
        violatedRule: 'Compliant — OSHA-1926.150(c) Fire Extinguisher Accessibility & Tag',
        recommendedRemediation:
          'No corrective action required. Continue scheduled monthly visual checks and annual professional servicing.',
        reviewStatus: 'Verified',
        inspectorNotes: 'Tag verified current through end of month.',
        accentRgb: [16, 185, 129],
        sceneStyle: 'extinguisher',
      },
    ],
  },
  {
    projectName: 'Harborview Logistics Hub — North Fire & Egress Wing',
    siteLocation: '880 Maritime Way, Dock 4, Tacoma WA',
    category: 'Fire Safety',
    videoFilename: 'sample-harborview-fire-safety-walkthrough.mp4',
    transcript: [
      {
        timestamp: '00:09',
        seconds: 9,
        speaker: 'Inspector',
        text: 'Entering Harborview Dock 4 North Wing for the quarterly fire safety and egress walkthrough.',
      },
      {
        timestamp: '00:22',
        seconds: 22,
        speaker: 'Inspector',
        text: 'Flagging a critical hazard by Bay 4B: two ungrounded 55-gallon flammable lacquer thinner drums are staged outside the fire-rated cabinet right next to a space heater.',
      },
      {
        timestamp: '00:51',
        seconds: 51,
        speaker: 'Inspector',
        text: 'Checking the portable extinguisher on Column N-6. Access is blocked by shrink-wrap carts and the inspection tag expired three months ago.',
      },
      {
        timestamp: '01:14',
        seconds: 74,
        speaker: 'Inspector',
        text: 'Moving down the north cross-aisle — the illuminated EXIT sign above Door N-2 has a burned-out ballast and is barely visible in low light.',
      },
      {
        timestamp: '01:36',
        seconds: 96,
        speaker: 'Inspector',
        text: 'North stairwell egress corridor is completely clear, panic bar latches cleanly, and emergency floor striping is unobstructed.',
      },
    ],
    findings: [
      {
        findingCode: 'FND-001',
        timestamp: '00:22',
        timestampSeconds: 22,
        issueTitle: 'Uncontained flammable solvent drums staged near ignition source',
        severity: 'Critical',
        visualEvidence:
          'Two 55-gallon flammable solvent drums sit directly on the concrete slab without secondary spill containment within 4 feet of an energized heater.',
        audioTranscriptQuote:
          'Two ungrounded 55-gallon flammable lacquer thinner drums are staged outside the fire-rated cabinet right next to a space heater.',
        violatedRule: 'OSHA-1926.152(a) — Flammable Liquid Storage & Containment',
        recommendedRemediation:
          'Relocate solvent drums immediately into UL-listed fire-rated flammable storage cabinets with bonding/grounding straps and remove portable ignition sources from the zone.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [220, 38, 38],
        sceneStyle: 'flammable',
      },
      {
        findingCode: 'FND-002',
        timestamp: '00:51',
        timestampSeconds: 51,
        issueTitle: 'Obstructed fire extinguisher with expired inspection tag at Column N-6',
        severity: 'Major',
        visualEvidence:
          'Rolling supply carts block direct reach to the mounted extinguisher at Column N-6, and the service tag has no initials from the past three monthly cycles.',
        audioTranscriptQuote:
          'Access is blocked by shrink-wrap carts and the inspection tag expired three months ago.',
        violatedRule: 'OSHA-1926.150(c) — Fire Extinguisher Accessibility & Inspection Tag',
        recommendedRemediation:
          'Clear a 36-inch radius around Column N-6, verify charge pressure and nozzle condition, and perform certified re-tagging immediately.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [217, 119, 6],
        sceneStyle: 'extinguisher',
      },
      {
        findingCode: 'FND-003',
        timestamp: '01:14',
        timestampSeconds: 74,
        issueTitle: 'Dimmed emergency EXIT signage ballast above Door N-2',
        severity: 'Minor',
        visualEvidence:
          'Overhead illuminated EXIT sign at Door N-2 exhibits failing lamp output with reduced legibility from 50 feet down the north aisle.',
        audioTranscriptQuote:
          'The illuminated EXIT sign above Door N-2 has a burned-out ballast and is barely visible in low light.',
        violatedRule: 'OSHA-1926.56(a) — Adequate Work Zone Illumination & Signage',
        recommendedRemediation:
          'Replace the EXIT fixture LED module and test the 90-minute battery backup circuit during weekly facilities checks.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [37, 99, 235],
        sceneStyle: 'signage',
      },
      {
        findingCode: 'FND-004',
        timestamp: '01:36',
        timestampSeconds: 96,
        issueTitle: 'North Stairwell egress corridor unobstructed and panic hardware verified',
        severity: 'Compliant',
        visualEvidence:
          'Full 48-inch egress corridor leading to North Stairwell is free of staging stock, floor markings are crisp, and crash-bar hardware opens smoothly.',
        audioTranscriptQuote:
          'North stairwell egress corridor is completely clear, panic bar latches cleanly, and emergency floor striping is unobstructed.',
        violatedRule: 'Compliant — NFPA-101-7.1.10 Egress Corridors & Exit Door Clearance',
        recommendedRemediation:
          'No corrective action required. Maintain clear zone markings during peak dock turnover.',
        reviewStatus: 'Verified',
        inspectorNotes: 'Panic hardware push test passed.',
        accentRgb: [16, 185, 129],
        sceneStyle: 'egress',
      },
    ],
  },
  {
    projectName: 'Summit Medical Pavilion — Level 5 Structural & Scaffolding Zone',
    siteLocation: '2150 Cedar Ridge Blvd, Tower B, Bellevue WA',
    category: 'Structural',
    videoFilename: 'sample-summit-structural-walkthrough.mp4',
    transcript: [
      {
        timestamp: '00:07',
        seconds: 7,
        speaker: 'Inspector',
        text: 'Starting Level 5 structural deck inspection on Tower B west elevation.',
      },
      {
        timestamp: '00:16',
        seconds: 16,
        speaker: 'Inspector',
        text: 'Stop work item along Gridline 4: a 12-foot section of perimeter slab edge is missing both the toprail and midrail with an unprotected 48-foot drop.',
      },
      {
        timestamp: '00:44',
        seconds: 44,
        speaker: 'Inspector',
        text: 'Inspecting the mason scaffold bay on the south facade. Two platform planks are missing on the inner run and there is no toeboard above the pedestrian walkway.',
      },
      {
        timestamp: '01:09',
        seconds: 69,
        speaker: 'Inspector',
        text: 'Near the core elevator lobby, scrap form lumber with bent nails is piled along the main travel path.',
      },
      {
        timestamp: '01:31',
        seconds: 91,
        speaker: 'Inspector',
        text: 'Checking temporary Stair Tower B from Level 4 to Level 5. Continuous steel handrails are firmly bolted, treads are clean, and landings are flush.',
      },
    ],
    findings: [
      {
        findingCode: 'FND-001',
        timestamp: '00:16',
        timestampSeconds: 16,
        issueTitle: 'Missing perimeter guardrail toprail and midrail at Gridline 4 slab edge',
        severity: 'Critical',
        visualEvidence:
          'Twelve-foot span between steel guardrail stanchions on Level 5 west perimeter lacks both toprail and midrail cables, exposing workers to a 48-foot fall hazard.',
        audioTranscriptQuote:
          'A 12-foot section of perimeter slab edge is missing both the toprail and midrail with an unprotected 48-foot drop.',
        violatedRule: 'OSHA-1926.501(b) — Fall Protection & Guardrail Systems',
        recommendedRemediation:
          'Barricade the perimeter zone immediately, enforce 100% personal fall arrest tie-off, and reinstall engineered 42-inch toprail and 21-inch midrail cables before resuming deck work.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [220, 38, 38],
        sceneStyle: 'guardrail',
      },
      {
        findingCode: 'FND-002',
        timestamp: '00:44',
        timestampSeconds: 44,
        issueTitle: 'Incomplete scaffold decking and missing toeboard on South Facade Bay 2',
        severity: 'Major',
        visualEvidence:
          'Elevated scaffold bay exhibits an 18-inch open gap along the interior working deck and omits required 3.5-inch toeboards above active lower-level traffic.',
        audioTranscriptQuote:
          'Two platform planks are missing on the inner run and there is no toeboard above the pedestrian walkway.',
        violatedRule: 'OSHA-1926.451(g) — Scaffolding Planking & Toeboard Stability',
        recommendedRemediation:
          'Tag scaffold out of service until a competent person installs full OSHA-grade planking with <=1-inch gaps and secures continuous toeboards.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [217, 119, 6],
        sceneStyle: 'scaffold',
      },
      {
        findingCode: 'FND-003',
        timestamp: '01:09',
        timestampSeconds: 69,
        issueTitle: 'Scrap form lumber with protruding nails along elevator lobby path',
        severity: 'Minor',
        visualEvidence:
          'Unstacked plywood cutoffs and 2x4 formwork pieces with exposed fasteners encroach into the marked pedestrian walkway outside Core B.',
        audioTranscriptQuote:
          'Scrap form lumber with bent nails is piled along the main travel path.',
        violatedRule: 'OSHA-1926.25(a) — Housekeeping & Trip Hazard Prevention',
        recommendedRemediation:
          'De-nail or bend protruding fasteners flat, clear lumber into the designated debris chute bin, and sweep the travel lane before shift change.',
        reviewStatus: 'Pending',
        inspectorNotes: '',
        accentRgb: [37, 99, 235],
        sceneStyle: 'cord',
      },
      {
        findingCode: 'FND-004',
        timestamp: '01:31',
        timestampSeconds: 91,
        issueTitle: 'Stair Tower B continuous handrails and non-slip treads verified compliant',
        severity: 'Compliant',
        visualEvidence:
          'Prefabricated steel access stairs between Levels 4 and 5 feature firmly anchored continuous 36-inch handrails, intact slip-resistant treads, and level landings.',
        audioTranscriptQuote:
          'Continuous steel handrails are firmly bolted, treads are clean, and landings are flush.',
        violatedRule: 'Compliant — IBC-1011.11 Stairway Handrails & Structural Soundness',
        recommendedRemediation:
          'No corrective action required. Continue weekly anchor bolt torque verification.',
        reviewStatus: 'Verified',
        inspectorNotes: 'Anchor bolts and stair pan welds verified solid.',
        accentRgb: [16, 185, 129],
        sceneStyle: 'stairway',
      },
    ],
  },
];

export function buildSampleWalkthrough(
  inspectorName: string,
  options?: {
    scenarioIndex?: number;
    inspectionDate?: string;
  }
): SampleWalkthroughPayload {
  const index = Math.max(0, Math.floor(options?.scenarioIndex ?? 0));
  const template = SAMPLE_SCENARIOS[index % SAMPLE_SCENARIOS.length];
  const cycleRound = Math.floor(index / SAMPLE_SCENARIOS.length) + 1;

  const rules = getDefaultRulesForCategory(template.category);
  const validClientDate =
    options?.inspectionDate && /^\d{4}-\d{2}-\d{2}$/.test(options.inspectionDate)
      ? options.inspectionDate
      : getLocalTodayIsoDate();

  const now = new Date();
  const timeStampSuffix = `${String(now.getHours()).padStart(2, '0')}:${String(
    now.getMinutes()
  ).padStart(2, '0')}`;
  const projectName =
    cycleRound > 1
      ? `${template.projectName} (Walkthrough #${cycleRound} · ${timeStampSuffix})`
      : template.projectName;

  const findings: SampleWalkthroughPayload['findings'] = template.findings.map(
    ({ accentRgb, sceneStyle, ...rest }) => ({
      ...rest,
      thumbnailDataUrl: buildSampleFramePngDataUrl(accentRgb, sceneStyle),
    })
  );

  return {
    projectName,
    siteLocation: template.siteLocation,
    inspectorName: inspectorName || 'Field Safety Inspector',
    inspectionDate: validClientDate,
    category: template.category,
    checklistTitle: DEFAULT_OSHA_CHECKLIST_TITLE,
    videoFilename: template.videoFilename,
    complianceRules: rules,
    transcript: template.transcript,
    findings,
  };
}
