import './suite-core.js';   // the suite's shared core: one seal for the floating buttons, the request queue, one "when and where"
import { engines } from './shared/engines.js';
import { SB } from './sb/index.js';
import { TBE } from './bonds/index.js';
import { BODY } from './body/index.js';
import { initHost } from './host.js';

engines.sb = SB;
engines.tbe = TBE;
engines.body = BODY;

initHost();
