import { NextResponse } from 'next/server';
import { getControls } from '@/lib/costs/controls';

// Asked by the data service before it spends the operator's key (#577). It says only yes or no, and no if unsure.

export const dynamic = 'force-dynamic';

export async function GET() {
  let allowed = false;
  try {
    allowed = !(await getControls()).stopped.operatorAi;
  } catch (err) {
    console.error('[costs] could not read the cost controls', err);
  }
  return NextResponse.json({ success: true, data: { allowed }, error: null }, { headers: { 'cache-control': 'no-store' } });
}
