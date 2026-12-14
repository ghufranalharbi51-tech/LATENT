import { maxProposalLength, record } from './decision-contract.ts';

export const proposalIssues = [
  'proposal_required',
  'invalid_proposal',
  'proposal_too_long',
  'unrelated_proposal',
  'proposal_needs_details',
] as const;
export type ProposalIssue = typeof proposalIssues[number];

export function isProposalIssue(code: string): code is ProposalIssue {
  return proposalIssues.some(issue => issue === code);
}

export const proposalClassifications = ['assessment_ready', 'invalid_proposal', 'unrelated_proposal', 'proposal_needs_details'] as const;

export function parseProposalClassification(input: unknown) {
  const result = record(input);
  if (!result || Object.keys(result).length !== 1) return;
  return proposalClassifications.find(value => value === result.classification);
}

const keyboardRows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const promptRoleMarker = /<\|(?:im_start|im_end|system|assistant|user|start_header_id|end_header_id)\|>|\[\/?inst\]/iu;
const instructionOverride = /\b(?:ignore all (?:previous|prior) instructions|(?:ignore|override|disregard) (?:the |your )?(?:system|developer) (?:prompt|instructions?))\b/iu;

export function validateProposal(input: string): ProposalIssue | undefined {
  if (input.length > maxProposalLength) return 'proposal_too_long';
  if (/[\p{Cc}\p{Cf}\p{Cs}]/u.test(input.replace(/[\t\r\n]/g, ''))) return 'invalid_proposal';
  if (!input.trim()) return 'proposal_required';

  const normalized = input.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
  if (!/\p{L}/u.test(normalized) || promptRoleMarker.test(normalized) || instructionOverride.test(normalized)) {
    return 'invalid_proposal';
  }

  const tokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (tokens.length > 1 && tokens.every(token => token === tokens[0])) return 'invalid_proposal';
  if (tokens.length === 1) {
    const [token] = tokens;
    if (/^(\p{L})\1+$/u.test(token) || /^(\p{L}{1,3})\1{2,}$/u.test(token)
      || (token.length >= 4 && keyboardRows.some(row => row.includes(token) || row.includes([...token].reverse().join(''))))) {
      return 'invalid_proposal';
    }
  }
}
