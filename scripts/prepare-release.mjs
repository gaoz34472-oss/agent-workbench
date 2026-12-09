import path from 'node:path';import {prepareRelease} from './release-lib.mjs';
const args=process.argv.slice(2);if(args.length!==2||args[0]!=='--out')throw new Error('Usage: node scripts/prepare-release.mjs --out <NEW_DIRECTORY>');
const manifest=prepareRelease(path.resolve(import.meta.dirname,'..'),args[1]);console.log(`Prepared ${manifest.files.length} public source files for ${manifest.version}, including verified bundled parsers. No accounts, runtime installations or Git history copied.`);
