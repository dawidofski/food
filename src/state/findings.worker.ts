import { findLinks } from '@/domain/findings';
import type { Days } from '@/state/days';

/** Works the links out away from the screen, so a slow phone goes on answering taps. Nothing leaves the device. */
self.onmessage = (e: MessageEvent<Days>) => { self.postMessage(findLinks(e.data.rows, e.data.weeks, e.data.supplements)); };
