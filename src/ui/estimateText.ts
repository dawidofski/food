import type { NoEstimate } from '@/state/estimate';

/** Why DeepSeek did not work a food out, and what helps. */
export function noEstimateText(why: NoEstimate): string {
  if (why === 'offline') return 'DeepSeek could not be reached. Check the connection and try again.';
  if (why === 'timeout') return 'DeepSeek took too long to answer. Try again in a moment.';
  if (why === 'rejected') return 'DeepSeek refused the request. Usually the key in Settings is wrong, or the DeepSeek account has no credit left.';
  if (why === 'no-key') return 'There is no DeepSeek key in Settings.';
  return 'DeepSeek was asked, but gave nothing usable for it. Other words may help, for example what is in it and how much.';
}
