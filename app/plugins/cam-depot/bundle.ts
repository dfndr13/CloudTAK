/**
 * Cam Depot for CloudTAK - entry point of the uploaded plugin bundle (CloudTAK 14.2+,
 * web and the iOS/Android apps). The web build uses index.ts directly.
 */
import CamDepotPlugin from './index.ts';
import { setBundle } from './lib/open.ts';

setBundle(true);

export default CamDepotPlugin;
