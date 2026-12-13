// An IPO on the conviction board (ADR 0098): a note and one alert for the next date still ahead. There is no price
// target, because an IPO has no price to watch until it lists. Pure: the IPO's status comes in as an argument.

import type { IpoTrigger } from '@/lib/alerts/types';
import type { Ipo, IpoStatus } from '@/lib/dashboard/iposApi';
import { fmtDay } from '@/lib/dashboard/ipoView';
import { TARGET_ALERT_NOTE_PREFIX } from './targetAlert';

/** The alert that is still useful for an IPO in this status, or null when none is (it has listed). */
export function ipoBoardTrigger(status: IpoStatus): IpoTrigger | null {
  switch (status) {
    case 'upcoming':
      return 'opens';
    case 'open':
      return 'last_day';
    case 'closed':
      return 'allotment_listing';
    case 'listed':
      return null;
  }
}

const WHEN: Partial<Record<IpoTrigger, string>> = {
  opens: 'opens',
  last_day: 'last day to apply',
  allotment_listing: 'allotment or listing day',
};

export function ipoAlertNote(name: string, trigger: IpoTrigger): string {
  return `${TARGET_ALERT_NOTE_PREFIX}: ${name} IPO ${WHEN[trigger] ?? trigger}`.slice(0, 200);
}

const STATUS_TEXT: Record<IpoStatus, string> = { upcoming: 'Upcoming', open: 'Open now', closed: 'Closed', listed: 'Listed' };

/** The line under an IPO on the board: its status and the dates that matter now. Undefined: it is off the data service's list. */
export function ipoBoardLine(ipo: Pick<Ipo, 'status' | 'open_date' | 'close_date' | 'allotment_date' | 'listing_date'> | undefined): string {
  if (!ipo) return 'IPO · no longer on the IPO list';
  const dates: Record<IpoStatus, string> = {
    upcoming: ipo.open_date ? `opens ${fmtDay(ipo.open_date)}` : 'opening date not announced',
    open: ipo.close_date ? `last day to apply ${fmtDay(ipo.close_date)}` : 'closing date not announced',
    closed: ipo.allotment_date || ipo.listing_date ? `allotment ${fmtDay(ipo.allotment_date)}, listing ${fmtDay(ipo.listing_date)}` : 'allotment date not announced',
    listed: ipo.listing_date ? `listed ${fmtDay(ipo.listing_date)}` : 'listed',
  };
  return `IPO · ${STATUS_TEXT[ipo.status]} · ${dates[ipo.status]}`;
}
