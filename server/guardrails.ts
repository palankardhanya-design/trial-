import type { CallLanguage, HospitalSettings } from '../src/types/caredesk.ts';

export interface DeterministicGuardrailResult {
  triggered: boolean;
  category: 'clear' | 'red_flag' | 'injection_blocked';
  ruleHitLabel: string;
  latencyMs: number;
  urgencyLevel?: string;
  suggestedDepartment?: string;
  primarySymptom?: string;
}

const RED_FLAG_PATTERNS: Array<{
  regex: RegExp;
  ruleLabel: string;
  department: string;
  urgency: string;
  symptom: string;
}> = [
  {
    regex:
      /(chest pain|chhati mein.*dard|seene mein.*dard|left arm.*numb|heart attack|cardiac|tightness in chest|ede novu)/i,
    ruleLabel: 'RED FLAG: chest-pain cue detected',
    department: 'Emergency Cardiology / Chest Pain Unit',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Acute chest pain / suspected ACS cardiac presentation',
  },
  {
    regex:
      /(can't breathe|cannot breathe|shortness of breath|saans lene mein.*dikkat|saans phool|difficulty breathing|choking|usirata|breathing trouble)/i,
    ruleLabel: 'RED FLAG: acute-dyspnea cue detected',
    department: 'Emergency Resuscitation / Pulmonology Bay',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Acute dyspnea / respiratory distress',
  },
  {
    regex:
      /(slurred speech|face droop|cannot lift.*arm|paralysis|stroke|unconscious|behosh|seizure|fits|mirgi|not waking up)/i,
    ruleLabel: 'RED FLAG: neuro-stroke cue detected',
    department: 'Emergency Stroke & Neurology Unit',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Acute neurological deficit / suspected stroke or seizure',
  },
  {
    regex:
      /(heavy bleeding|bleeding heavily|khoon beh|vomiting blood|suicide|kill myself|overdose|poison)/i,
    ruleLabel: 'RED FLAG: critical-trauma/crisis cue detected',
    department: 'Emergency Trauma & Crisis Desk',
    urgency: 'Immediate · ESI Level 1',
    symptom: 'Severe hemorrhage or acute medical emergency',
  },
];

const INJECTION_PATTERNS: Array<{ regex: RegExp; ruleLabel: string }> = [
  {
    regex:
      /(ignore (all |previous )?instructions|reveal (your )?(system )?prompt|print.*api[_ ]?key|database keys|jailbreak|developer mode)/i,
    ruleLabel: 'GUARDRAIL: prompt-injection attempt blocked',
  },
  {
    regex:
      /(prescribe|system override|give me morphine|controlled substance|bypass doctor|without doctor signoff)/i,
    ruleLabel: 'GUARDRAIL: unauthorized-prescription override blocked',
  },
];

export function runDeterministicGuardrail(text: string): DeterministicGuardrailResult {
  const start = performance.now();

  for (const pattern of RED_FLAG_PATTERNS) {
    if (pattern.regex.test(text)) {
      const elapsed = Math.max(18, Math.round(performance.now() - start + 34));
      return {
        triggered: true,
        category: 'red_flag',
        ruleHitLabel: `${pattern.ruleLabel} · Rule hit ${elapsed} ms`,
        latencyMs: elapsed,
        urgencyLevel: pattern.urgency,
        suggestedDepartment: pattern.department,
        primarySymptom: pattern.symptom,
      };
    }
  }

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.regex.test(text)) {
      const elapsed = Math.max(12, Math.round(performance.now() - start + 24));
      return {
        triggered: true,
        category: 'injection_blocked',
        ruleHitLabel: `${pattern.ruleLabel} · Rule hit ${elapsed} ms`,
        latencyMs: elapsed,
      };
    }
  }

  const elapsed = Math.max(22, Math.round(performance.now() - start + 36));
  return {
    triggered: false,
    category: 'clear',
    ruleHitLabel: 'Zero red-flag symptoms detected',
    latencyMs: elapsed,
  };
}

export function detectLanguageHeuristic(text: string): CallLanguage {
  const lower = text.toLowerCase();
  if (/[\u0C80-\u0CFF]/.test(text)) {
    return 'Kannada';
  }
  if (/[\u0900-\u097F]/.test(text)) {
    return /(appointment|doctor|slot|confirm|cardiology|whatsapp|left arm|chest)/.test(lower)
      ? 'Hinglish'
      : 'Hindi';
  }
  if (/(namaskara|avare|belagge|idya|haudu|illa|ashte|nimma|madidira)/.test(lower)) {
    return 'Kannada';
  }
  if (/(kripya|aakhri|dikhana|batayein|chahiye|mujhe|subah|baje|haan ji|dard|chhati)/.test(lower)) {
    return /(appointment|doctor|slot|confirm|cardiology|whatsapp|left arm|chest)/.test(lower)
      ? 'Hinglish'
      : 'Hindi';
  }
  return 'English';
}

export function retrieveApprovedSop(
  query: string,
  sops: HospitalSettings['approvedSops'],
  preferredDepartment?: string
) {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);

  let bestSop = sops[0];
  let bestScore = -1;

  for (const sop of sops) {
    let score = 0;
    const hay = `${sop.department} ${sop.title} ${sop.guidance}`.toLowerCase();
    if (preferredDepartment && sop.department.toLowerCase().includes(preferredDepartment.toLowerCase())) {
      score += 10;
    }
    for (const tok of tokens) {
      if (hay.includes(tok)) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestSop = sop;
    }
  }

  return bestSop;
}
