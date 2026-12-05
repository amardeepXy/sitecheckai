import type { ComplianceRule, InspectionCategory } from '../types/inspection.ts';

export type StandardPresetId = 'osha' | 'irc';
export type CustomRulesMode = 'replace' | 'merge';

export const DEFAULT_OSHA_CHECKLIST_TITLE =
  'OSHA 29 CFR 1926 & General Field Safety Baseline';

export const DEFAULT_IRC_CHECKLIST_TITLE =
  'IRC / California Residential & Existing Building Code (Home Inspection Baseline)';

export const DEFAULT_OSHA_RULES: ComplianceRule[] = [
  {
    code: 'OSHA-1926.405(b)',
    category: 'Electrical',
    title: 'Electrical Panel Enclosure & Cover Integrity',
    requirement:
      'All electrical cabinets, pull boxes, junction boxes, and breaker panels must have secure covers with zero exposed live conductors or open knockouts.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'OSHA-1926.404(b)',
    category: 'Electrical',
    title: 'GFCI Protection & Extension Cord Condition',
    requirement:
      'Temporary power circuits and portable tools on job sites require working GFCI protection and undamaged cords with intact grounding pins.',
    defaultSeverity: 'Major',
  },
  {
    code: 'OSHA-1926.403(i)',
    category: 'Electrical',
    title: 'Electrical Panel Clearance (36-Inch Rule)',
    requirement:
      'Maintain at least 36 inches of clear, unobstructed working space in front of all electrical panels and disconnect switches.',
    defaultSeverity: 'Major',
  },
  {
    code: 'OSHA-1926.150(c)',
    category: 'Fire Safety',
    title: 'Fire Extinguisher Accessibility & Inspection Tag',
    requirement:
      'Portable fire extinguishers must be mounted, unobstructed, properly pressurized in the green zone, and carry a current monthly inspection tag.',
    defaultSeverity: 'Major',
  },
  {
    code: 'NFPA-101-7.1.10',
    category: 'Fire Safety',
    title: 'Egress Corridors & Exit Door Clearance',
    requirement:
      'Means of egress, stairwells, and fire exit doors must remain completely free of stored materials, debris, locks, or obstructions.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'OSHA-1926.152(a)',
    category: 'Fire Safety',
    title: 'Flammable Liquid Storage & Containment',
    requirement:
      'Flammable and combustible liquids must be stored in approved safety cans or fire-rated cabinets away from ignition sources.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'OSHA-1926.501(b)',
    category: 'Structural',
    title: 'Fall Protection & Guardrail Systems',
    requirement:
      'Unprotected sides, edges, wall openings, and floor holes 6 feet or more above lower levels require compliant guardrails, covers, or personal fall arrest systems.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'OSHA-1926.451(g)',
    category: 'Structural',
    title: 'Scaffolding Planking & Toeboard Stability',
    requirement:
      'Scaffold platforms must be fully planked, leveled on mudsills/baseplates, and fitted with midrails, toprails, and toeboards.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IBC-1011.11',
    category: 'Structural',
    title: 'Stairway Handrails & Structural Soundness',
    requirement:
      'Stairs with four or more risers must have continuous, firmly anchored handrails and undamaged treads without cracking or settlement hazards.',
    defaultSeverity: 'Major',
  },
  {
    code: 'OSHA-1926.25(a)',
    category: 'General Property',
    title: 'Housekeeping & Trip Hazard Prevention',
    requirement:
      'Walkways, work zones, and staging areas must be kept clear of protruding nails, loose scrap lumber, standing water, and unmarked trip hazards.',
    defaultSeverity: 'Minor',
  },
  {
    code: 'OSHA-1926.100(a)',
    category: 'General Property',
    title: 'Mandatory PPE Compliance in Active Zones',
    requirement:
      'Personnel in active construction or utility areas must wear required hard hats, eye protection, high-visibility vests, and protective footwear.',
    defaultSeverity: 'Major',
  },
  {
    code: 'OSHA-1926.56(a)',
    category: 'General Property',
    title: 'Adequate Work Zone Illumination & Signage',
    requirement:
      'Active corridors, mechanical rooms, and hazard zones must have adequate lighting and clearly legible caution or danger signage.',
    defaultSeverity: 'Minor',
  },
];

export const DEFAULT_IRC_RULES: ComplianceRule[] = [
  {
    code: 'IRC-R803.1 / CEBC-706',
    category: 'Structural',
    title: 'Roof Sheathing, Decking & Ridge Cap Continuity',
    requirement:
      'Wood structural roof sheathing (OSB/plywood) must be continuous, properly bearing on rafters or trusses, and solidly fastened beneath all shingles, ridge caps, and hips with zero missing sheathing gaps or exposed underlayment.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'IRC-R905.2.8 / CBC-1503.2',
    category: 'Structural',
    title: 'Roof Flashing, Drip Edge & Weatherproofing',
    requirement:
      'Corrosion-resistant metal drip edge, step flashing, valley flashing, and kick-out flashing must be installed tightly at all eaves, rakes, roof-to-wall intersections, and roof penetrations without gaps or reversed laps.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IRC-R703.1 / CBC-1404',
    category: 'Structural',
    title: 'Exterior Siding, Soffit, Window Trim & Corner Board Attachment',
    requirement:
      'Exterior wall coverings, window and door trim, corner boards, fascia, and soffit panels must be securely fastened with corrosion-resistant fasteners to framing members (no single-nailed loose trim, sagging soffits, or unsealed water-intrusion gaps).',
    defaultSeverity: 'Major',
  },
  {
    code: 'IFGC-404.12 / CPC-1211',
    category: 'General Property',
    title: 'Fuel Gas Meter Mounting, Piping Support & Leak Integrity',
    requirement:
      'Fuel gas meters, regulators, and exterior gas piping must be level, rigidly supported on approved brackets or hangers without strain on risers, protected from corrosion/impact, and 100% free of active gas leaks.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'IRC-N1102.1 / Title-24-150.0',
    category: 'General Property',
    title: 'Thermal Insulation Depth, R-Value & Building Envelope',
    requirement:
      'Attic, ceiling, wall, and floor thermal insulation must be installed uniformly to required R-value depth without missing batts, uninsulated voids, compressed zones, or unsealed attic access hatches.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IRC-R502.1 / CEBC-503',
    category: 'Structural',
    title: 'Structural Framing, Joists, Trusses & Load-Bearing Integrity',
    requirement:
      'Floor joists, rafters, engineered roof trusses, headers, and load-bearing studs must be plumb, undamaged, never over-notched or cut, and secured with complete metal hangers and bearing plates.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'IRC-R401.3 / CBC-1804.4',
    category: 'Structural',
    title: 'Foundation Integrity, Site Grading & Drainage Slope',
    requirement:
      'Foundation walls and slabs must be free of structural cracking or settlement, finished grade must slope away from the building (minimum 6 inches fall within the first 10 feet), and downspouts must discharge clear of foundations.',
    defaultSeverity: 'Major',
  },
  {
    code: 'NEC-110.12 / IRC-E3601',
    category: 'Electrical',
    title: 'Service Panel Enclosure, Bonding & Circuit Identification',
    requirement:
      'Main and sub-distribution breaker panels must have dead-front covers installed, knockouts sealed, neutral and ground conductors properly separated in subpanels, and a legible circuit directory.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'NEC-210.8 / IRC-E3902',
    category: 'Electrical',
    title: 'GFCI & AFCI Protection (Kitchen, Bath, Garage & Exterior)',
    requirement:
      'All receptacles serving kitchens, bathrooms, garages, crawlspaces, unfinished basements, and exterior locations must have working GFCI/AFCI protection and weather-resistant in-use covers outdoors.',
    defaultSeverity: 'Major',
  },
  {
    code: 'NEC-314.17 / IRC-E3905',
    category: 'Electrical',
    title: 'Junction Box Covers, Cable Stapling & Wiring Workmanship',
    requirement:
      'All wire splices must be enclosed inside accessible, covered junction boxes with strain-relief connectors, and nonmetallic cable (NM-B) must be supported and protected from physical damage.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IRC-P2801 / CPC-507.2',
    category: 'General Property',
    title: 'Water Heater Seismic Strapping & T&P Relief Discharge',
    requirement:
      'Water heaters must be anchored with upper and lower seismic straps, equipped with a listed Temperature & Pressure (T&P) relief valve, and fitted with a full-size discharge pipe terminating safely.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IRC-P3005 / CPC-701',
    category: 'General Property',
    title: 'Plumbing Supply, DWV Slope, Trap Venting & Leak Prevention',
    requirement:
      'Water supply piping and drain-waste-vent (DWV) lines must be leak-free, properly supported, sloped at 1/4 inch per foot minimum, and protected by vented P-traps at every plumbing fixture.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IRC-R314 / CBC-907.2',
    category: 'Fire Safety',
    title: 'Smoke Alarms, Carbon Monoxide Detectors & Garage Fire Separation',
    requirement:
      'Hardwired/interconnected smoke and CO alarms must be installed in all bedrooms, hallways, and stories; attached garages must maintain intact 5/8-inch Type X gypsum fire separation and self-closing fire-rated doors.',
    defaultSeverity: 'Critical',
  },
  {
    code: 'IRC-R310 / IRC-R311',
    category: 'Fire Safety',
    title: 'Emergency Egress Windows, Exit Doors & Stair Guardrails',
    requirement:
      'Bedrooms must have compliant emergency escape and rescue openings; stairways, porches, and decks >30 inches above grade require 36-inch guards with <4-inch baluster spacing and continuous graspable handrails.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IRC-M1502 / CMC-504',
    category: 'Fire Safety',
    title: 'HVAC Ductwork, Exhaust Termination & Combustion Flue Venting',
    requirement:
      'Dryer, bath, and kitchen exhaust ducts must terminate outside the building envelope (never into attics or crawlspaces) with backdraft dampers, and fuel-burning appliances must have intact flue venting.',
    defaultSeverity: 'Major',
  },
  {
    code: 'IRC-R303 / CBC-1203',
    category: 'General Property',
    title: 'Attic & Crawlspace Ventilation, Moisture Barrier & Access',
    requirement:
      'Attic spaces (ridge, soffit, or gable vents) and under-floor crawlspaces must have unobstructed cross-ventilation, intact vapor retarders, and dry conditions free of fungal growth or wood rot.',
    defaultSeverity: 'Minor',
  },
];

export function getPresetChecklistTitle(presetId: StandardPresetId): string {
  return presetId === 'irc'
    ? DEFAULT_IRC_CHECKLIST_TITLE
    : DEFAULT_OSHA_CHECKLIST_TITLE;
}

export function getPresetStandardSummary(
  presetId: StandardPresetId,
  category: InspectionCategory
): string {
  if (presetId === 'irc') {
    return `International Residential Code (IRC), California Building & Existing Building Code (CBC/CEBC Title 24), IFGC, and NEC residential home inspection rules prioritized for ${category}.`;
  }
  return `Prioritized OSHA 29 CFR 1926, NFPA 101, and IBC baseline safety rules for ${category} field inspections.`;
}

export function getPresetRulesForCategory(
  presetId: StandardPresetId,
  category: InspectionCategory
): ComplianceRule[] {
  const source = presetId === 'irc' ? DEFAULT_IRC_RULES : DEFAULT_OSHA_RULES;
  const prioritized = source.filter((r) => r.category === category);
  const secondary = source.filter((r) => r.category !== category);
  return [...prioritized, ...secondary];
}

export function getDefaultRulesForCategory(
  category: InspectionCategory
): ComplianceRule[] {
  return getPresetRulesForCategory('osha', category);
}

/**
 * Prevents residential/architectural/MEP building defects from being misclassified
 * under unrelated OSHA construction worker-safety clauses (such as mapping missing
 * roof sheathing to OSHA-1926.501 Fall Protection or loose window trim / gas meters
 * to OSHA-1926.25 Housekeeping).
 */
export function normalizeBuildingDefectRuleMapping(params: {
  issueTitle: string;
  visualEvidence: string;
  violatedRule: string;
  recommendedRemediation?: string;
}): string {
  const rawRule = (params.violatedRule || '').trim();
  const text = `${params.issueTitle} ${params.visualEvidence} ${params.recommendedRemediation || ''}`.toLowerCase();

  // Check if the rule is one of the worker-safety OSHA clauses often misused as a catch-all
  const isWorkerSafetyOshaCatchAll =
    /OSHA-1926\.(501|25|451|100|56|152|150)/i.test(rawRule) ||
    /General Site Safety Standard/i.test(rawRule);

  if (!isWorkerSafetyOshaCatchAll) {
    return rawRule || 'General Building Code Defect — IRC / CBC Compliance';
  }

  // Only keep OSHA-1926.501 if the finding actually describes worker fall protection, guardrails, harness, or floor holes
  const isGenuineFallProtection =
    /\b(guardrail|harness|lanyard|fall arrest|fall protection|toeboard|unprotected edge|perimeter cable)\b/i.test(
      text
    ) && !/\b(sheathing|shingle|ridge cap|drip edge|flashing|roof deck|osb)\b/i.test(text);

  // Only keep OSHA-1926.25 if the finding actually describes walkway debris, scrap trash, or cord trip hazards
  const isGenuineHousekeeping =
    /\b(trip hazard|walkway debris|extension cord|scrap lumber on floor|standing water in corridor|housekeeping)\b/i.test(
      text
    ) &&
    !/\b(window trim|corner board|siding|soffit|fascia|flashing|drip edge|sheathing|insulation|gas meter|gas leak|drywall|caulk|sealant|gutter|downspout)\b/i.test(
      text
    );

  if (
    (/OSHA-1926\.501/i.test(rawRule) && isGenuineFallProtection) ||
    (/OSHA-1926\.25/i.test(rawRule) && isGenuineHousekeeping)
  ) {
    return rawRule;
  }

  // Remap residential & building defects to their accurate IRC / CBC / CEBC / IFGC / NEC clause
  if (
    /\b(roof sheathing|missing sheathing|ridge cap|roof deck|osb sheathing|plywood decking|shingle)\b/i.test(
      text
    )
  ) {
    return 'IRC-R803.1 / CEBC-706 — Roof Sheathing, Decking & Ridge Cap Continuity';
  }

  if (
    /\b(drip edge|flashing|kick-out|valley flashing|step flashing|eave|rake edge|roof penetration)\b/i.test(
      text
    )
  ) {
    return 'IRC-R905.2.8 / CBC-1503.2 — Roof Flashing, Drip Edge & Weatherproofing';
  }

  if (
    /\b(window trim|corner board|siding|soffit|fascia|lap siding|trim board|exterior trim|single-nailed|unsecured.*trim|cladding|stucco)\b/i.test(
      text
    )
  ) {
    return 'IRC-R703.1 / CBC-1404 — Exterior Siding, Soffit, Window Trim & Corner Board Attachment';
  }

  if (
    /\b(gas meter|gas leak|gas piping|gas line|gas regulator|gas valve|fuel gas|sediment trap)\b/i.test(
      text
    )
  ) {
    return 'IFGC-404.12 / CPC-1211 — Fuel Gas Meter Mounting, Piping Support & Leak Integrity';
  }

  if (
    /\b(insulation|r-value|fiberglass batt|blown-in|thermal envelope|uninsulated|attic insulation|vapor barrier)\b/i.test(
      text
    )
  ) {
    return 'IRC-N1102.1 / Title-24-150.0 — Thermal Insulation Depth, R-Value & Building Envelope';
  }

  if (
    /\b(water heater|seismic strap|t&p|relief valve|plumbing|p-trap|drain line|dwv|hose bibb|faucet|supply pipe|water leak)\b/i.test(
      text
    )
  ) {
    return 'IRC-P2801 / CPC-701 — Plumbing System, Water Heater & Piping Integrity';
  }

  if (
    /\b(hvac|ductwork|duct|exhaust vent|dryer vent|bath fan|flue|furnace|condenser|combustion air)\b/i.test(
      text
    )
  ) {
    return 'IRC-M1502 / CMC-504 — HVAC Ductwork, Exhaust Termination & Mechanical Venting';
  }

  if (
    /\b(joist|rafter|truss|stud|header|load-bearing|framing|beam|subfloor|sill plate)\b/i.test(
      text
    )
  ) {
    return 'IRC-R502.1 / CEBC-503 — Structural Framing, Joists, Trusses & Load-Bearing Integrity';
  }

  if (
    /\b(foundation|grading|drainage|downspout|gutter|slab crack|stem wall|crawlspace moisture)\b/i.test(
      text
    )
  ) {
    return 'IRC-R401.3 / CBC-1804.4 — Foundation Integrity, Site Grading & Drainage Slope';
  }

  if (
    /\b(attic vent|ridge vent|soffit vent|gable vent|crawlspace vent|ventilation)\b/i.test(
      text
    )
  ) {
    return 'IRC-R303 / CBC-1203 — Attic & Crawlspace Ventilation & Moisture Control';
  }

  return rawRule;
}
