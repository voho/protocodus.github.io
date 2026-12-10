import assert from 'node:assert/strict';
import { canonicalRedirect } from '../worker/samplibro.mjs';

const check = (from, to) => assert.equal(canonicalRedirect(new URL(from)), to, from);
check('https://protocodus.cz/product/?a=1', null);
check('http://protocodus.cz/product/?a=1', 'https://protocodus.cz/product/?a=1');
check('https://www.protocodus.cz/fun/', 'https://protocodus.cz/fun/');
check('http://www.protocodus.cz/', 'https://protocodus.cz/');
check('http://localhost:8787/', null);
check('https://protocodus-github-io.example.workers.dev/', null);
console.log('canonical host redirects ok');
