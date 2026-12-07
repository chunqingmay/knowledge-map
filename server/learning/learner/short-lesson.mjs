import { publicUrl } from './evidence.mjs';

const clean = (value) => typeof value === 'string' ? value.trim() : '';

/** The model can cite located, verified excerpts. Nearby reading context is intentionally excluded. */
export function collectConclusionProofs(materials) {
  const proofs = [];
  const seen = new Set();
  for (const [role, material] of Object.entries(materials)) {
    if (!material) continue;
    const passages = [
      ['quote', { ...material, quote: material.originalQuote || material.quote }],
      ...Object.entries(material.evidence || {}).map(([kind, proof]) => [`evidence-${kind}`, proof]),
      ...(material.positions || []).map((position, index) => [`position-${index + 1}`, position]),
      ['version', material.versionEvidence],
      ['translation', material.translationEvidence],
    ];
    for (const [kind, proof] of passages) {
      const url = publicUrl(proof?.url);
      const excerpt = clean(proof?.quote);
      const location = clean(proof?.location);
      if (!url?.startsWith('https://') || !excerpt || !location) continue;
      const key = JSON.stringify([url, location, excerpt]);
      if (seen.has(key)) continue;
      seen.add(key);
      proofs.push({ id: `${role}-${kind}`, title: clean(material.title) || new URL(url).hostname,
        url, location, excerpt, sourceKind: material.kind, version: material.version });
    }
  }
  return proofs;
}

function normalizePractice(proposed) {
  const prompt = clean(proposed?.prompt);
  const explanation = clean(proposed?.explanation);
  const choices = Array.isArray(proposed?.choices) ? proposed.choices.map(clean) : [];
  const { correctIndex } = proposed || {};
  if (!prompt || prompt.length > 350 || !explanation || explanation.length > 400 ||
      choices.length < 2 || choices.length > 4 || choices.some((choice) => !choice || choice.length > 120) ||
      new Set(choices).size !== choices.length || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= choices.length) {
    return null;
  }
  return { prompt, choices, correctIndex, explanation };
}

export function normalizeEvidenceReferences(claimed, proofs) {
  const evidence = { status: 'unverified', entries: [] };
  if (claimed?.status === 'supported' || claimed?.status === 'inference') {
    const byId = new Map(proofs.map((proof) => [proof.id, proof]));
    const references = Array.isArray(claimed.references) ? claimed.references : [];
    if (references.length > 0 && references.length <= 3) {
      const matching = references.map((ref) => {
        const proof = byId.get(ref?.id);
        return proof && clean(ref.excerpt) === proof.excerpt ? proof : null;
      });
      // A mixed valid and invented reference could make a partially sourced claim look fully supported.
      if (matching.every(Boolean) && new Set(matching).size === matching.length) {
        evidence.status = claimed.status;
        evidence.entries = matching.map(({ title, url, location, excerpt }) => ({ title, url, location, excerpt }));
      }
    }
  }
  return evidence;
}

export function normalizeShortLesson(proposed, proofs) {
  const conclusion = clean(proposed?.conclusion);
  if (!conclusion || conclusion.length > 350) return null;

  const evidence = normalizeEvidenceReferences(proposed.evidence, proofs);
  const practice = normalizePractice(proposed.practice);
  return { conclusion, evidence, ...(practice ? { practice } : {}) };
}

export function reviewEvidenceReferences(evidence, evidenceReview) {
  if (evidence.entries.length && clean(evidenceReview?.reason)) {
    if (evidenceReview.status === 'supported' && evidence.status === 'supported') {
      return evidence;
    } else if (['supported', 'inference'].includes(evidenceReview.status) &&
        ['supported', 'inference'].includes(evidence.status)) {
      return { ...evidence, status: 'inference' };
    }
  }
  return { status: 'unverified', entries: [] };
}

export function applyShortLessonReview(lesson, checks) {
  const evidence = reviewEvidenceReferences(lesson.evidence, checks?.conclusionEvidence);
  const practice = checks?.exercise?.passed === true && clean(checks.exercise.reason) ? lesson.practice : null;
  return { conclusion: lesson.conclusion, evidence, ...(practice ? { practice } : {}) };
}
