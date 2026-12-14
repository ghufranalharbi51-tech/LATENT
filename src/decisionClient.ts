import {
  decisionPath, maxProposalLength, parseDecisionResponse, record, type DecisionRequest, type DecisionResponse,
} from '../shared/decision-contract';

import type { ProposalIssue } from '../shared/proposal-validation';
import { checkSessionResponse } from './sessionClient';

export const proposalIssueMessages: Record<ProposalIssue, string> = {
  proposal_required: 'A proposed maintenance action is required before analysis.',
  invalid_proposal: 'Enter a meaningful maintenance action.',
  proposal_too_long: `Shorten your proposal to ${maxProposalLength.toLocaleString('en-US')} characters or fewer.`,
  unrelated_proposal: 'Your proposal must relate to engine inspection or maintenance.',
  proposal_needs_details: 'Specify what you want to inspect or change.',
};

const messages: Record<string, string> = {
  ...proposalIssueMessages,
  validation_unavailable: 'Could not validate your proposal. Try again.',
  analysis_in_progress: 'An assessment is already in progress. Wait for it to finish before trying again.',
  analysis_disabled: 'AI analysis is disabled for this build.',
  session_required: 'Your session expired. Sign in again to continue.',
  session_unavailable: 'Could not verify your session. Try again later.',
  rate_limited: 'Too many requests. Try again when the study limit resets.',
  provider_temporarily_unavailable: 'The AI provider is temporarily unavailable. Try again shortly.',
  provider_quota: 'The AI provider quota is exhausted. Try again after it resets.',
  invalid_request: 'Check your proposal and the selected context, then try again.',
  request_timeout: 'The proposal could not be uploaded in time. Try again.',
  payload_too_large: 'Shorten your proposal and try again.',
  invalid_ai_response: 'The AI returned a result LATENT could not validate. You can retry with the same proposal.',
};

export class DecisionRequestError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

export async function analyzeProposal(body: DecisionRequest, signal: AbortSignal): Promise<DecisionResponse> {
  const unavailable = 'AI analysis is unavailable. Try again later.';
  let response: Response;
  try {
    response = await fetch(decisionPath, {
      method: 'POST', signal, credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new DecisionRequestError(unavailable, 'provider_unavailable');
  }
  const raw: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const code = record(raw)?.code;
    checkSessionResponse(response, code);
    const errorCode = typeof code === 'string' ? code : 'provider_unavailable';
    const message = Object.prototype.hasOwnProperty.call(messages, errorCode) ? messages[errorCode] : unavailable;
    throw new DecisionRequestError(message, errorCode);
  }
  const result = parseDecisionResponse(raw);
  if (!result) throw new DecisionRequestError(messages.invalid_ai_response, 'invalid_ai_response');
  return result;
}
