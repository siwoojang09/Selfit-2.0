import * as THREE from './vendor/three.module.js';
import {loadAnatomy} from './anatomy-assets/load.mjs?v=2026-12-04slacks2';

const [female,male]=await Promise.all(['female','male'].map(model=>loadAnatomy(model,THREE)));
export const anatomyLibrary={female,male};
