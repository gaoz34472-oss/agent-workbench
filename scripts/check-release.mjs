import path from 'node:path';import {checkRelease} from './release-lib.mjs';
const errors=checkRelease(path.resolve(import.meta.dirname,'..'));
if(errors.length){console.error(errors.join('\n'));process.exitCode=1;}else console.log('Release source checks passed (allowlist, metadata, local links, credential and machine-path patterns). Review content before publication.');
