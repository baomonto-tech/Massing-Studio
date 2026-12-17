#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tokenize } from './build-vector-index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STORE_FILE = path.join(__dirname, 'mlp_vector_store.json');

function queryStore(queryText, topK = 4) {
  if (!fs.existsSync(STORE_FILE)) {
    console.error('Vector store not found. Run: node knowledge/build-vector-index.mjs');
    process.exit(1);
  }
  const store = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  const qTokens = tokenize(queryText);
  if (qTokens.length === 0) {
    console.error('Provide a non-empty search query.');
    process.exit(1);
  }

  const qTf = new Map();
  for (const t of qTokens) qTf.set(t, (qTf.get(t) || 0) + 1);

  const qVec = {};
  let normSq = 0;
  for (const [tok, count] of qTf.entries()) {
    const idf = store.idf[tok] || 1.0;
    const w = (1 + Math.log(count)) * idf;
    qVec[tok] = w;
    normSq += w * w;
  }
  const qNorm = Math.sqrt(normSq) || 1;
  for (const tok of Object.keys(qVec)) qVec[tok] /= qNorm;

  const scored = store.documents.map((doc) => {
    let cosine = 0;
    for (const [tok, qw] of Object.entries(qVec)) {
      if (doc.vector[tok]) cosine += qw * doc.vector[tok];
    }
    // Small heading boost
    const headLower = `${doc.docTitle} ${doc.section}`.toLowerCase();
    let headHits = 0;
    for (const tok of qTokens) {
      if (headLower.includes(tok)) headHits++;
    }
    const score = cosine + headHits * 0.04;
    return { doc, score, cosine };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, topK);

  console.log(`\nQuery: "${queryText}" (Top ${top.length} of ${store.chunkCount} chunks)\n`);
  for (let i = 0; i < top.length; i++) {
    const { doc, score } = top[i];
    console.log(
      `[${i + 1}] ${doc.id} (score=${score.toFixed(3)}) | ${doc.source} :: ${doc.section} [tags: ${doc.tags.join(', ')}]`
    );
    const preview = doc.text.replace(/\s+/g, ' ').slice(0, 260);
    console.log(`    ${preview}${doc.text.length > 260 ? '...' : ''}\n`);
  }
}

const args = process.argv.slice(2);
const query = args[0] || '';
const k = args[1] ? Math.max(1, parseInt(args[1], 10)) : 4;
if (!query) {
  console.log('Usage: node knowledge/query-kb.mjs "<query>" [topK]');
  process.exit(0);
}
queryStore(query, k);
