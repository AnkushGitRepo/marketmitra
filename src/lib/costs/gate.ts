// The questions asked at each spend point (#577, ADR 0106, #733). If the switches cannot be read, operator-paid AI
// and emails stay off (fail-closed), while scheduled jobs go on.

import { getControls, type Controls } from './controls';
import { claimCall, OPERATOR } from './ledger';

export type Gate = { ok: true } | { ok: false; reason: string };

async function readControls(): Promise<Controls | null> {
  try {
    return await getControls();
  } catch (err) {
    console.error('[costs] could not read the cost controls', err);
    return null;
  }
}

export async function claimOperatorAiCall(): Promise<Gate> {
  const controls = await readControls();
  if (!controls) return { ok: false, reason: 'Operator AI is off because the cost controls could not be read.' };
  if (controls.stopped.operatorAi) return { ok: false, reason: 'Operator AI is stopped by its kill switch.' };
  try {
    const claimed = await claimCall(OPERATOR, 'aiCall', controls.limits.operatorAiCalls);
    return claimed ? { ok: true } : { ok: false, reason: 'Operator AI reached its daily limit.' };
  } catch (err) {
    console.error('[costs] could not count an operator AI call', err);
    return { ok: false, reason: 'Operator AI is off because usage could not be counted.' };
  }
}

export async function claimEmail(): Promise<Gate> {
  const controls = await readControls();
  if (!controls) return { ok: false, reason: 'Email sending is off because the cost controls could not be read.' };
  if (controls.stopped.emails) return { ok: false, reason: 'Email sending is stopped by its kill switch.' };
  try {
    const claimed = await claimCall(OPERATOR, 'email', controls.limits.emails ?? null);
    return claimed ? { ok: true } : { ok: false, reason: 'The daily email limit is reached.' };
  } catch (err) {
    console.error('[costs] could not count an email', err);
    return { ok: false, reason: 'Email sending is off because usage could not be counted.' };
  }
}

export async function scheduledJobsStopped(): Promise<boolean> {
  return (await readControls())?.stopped.scheduledJobs ?? false;
}
