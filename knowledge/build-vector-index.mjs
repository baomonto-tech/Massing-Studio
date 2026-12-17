#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_FILE = path.join(__dirname, 'mlp_vector_store.json');

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were',
  'will', 'have', 'has', 'had', 'not', 'but', 'can', 'all', 'per', 'via', 'use', 'used',
  'using', 'also', 'when', 'than', 'then', 'only', 'both', 'each', 'more', 'most', 'its',
  'any', 'one', 'two', 'three', 'four', 'five', 'six', 'may', 'must', 'should',
]);

export function tokenize(text) {
  return String(text)
    .toLowerCase()
    .replace(/[`*_#|>|[\](){}:;,"'!?]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function inferTags(source, heading, body) {
  const txt = `${source} ${heading} ${body}`.toLowerCase();
  const tags = [];
  if (/nofa|gfa|cfa|cost|rlb|mod|budget/.test(txt)) tags.push('cost-area');
  if (/sbdg|app-152|app-151|app-130|hkpsg|b\(p\)r|ozp|query|statutory/.test(txt)) tags.push('statutory');
  if (/phase|phasing|review|markup|cdo|rebalanc/.test(txt)) tags.push('phasing-review');
  if (/rhino|3dm|grasshopper|facade|enscape|gemini|render|make2d/.test(txt)) tags.push('3d-render');
  if (/cuhk|hkust|hsKtl|lsld|precedent|benchmark/i.test(txt)) tags.push('precedent');
  if (/stage|gate|qa|reproduc|playbook/.test(txt)) tags.push('workflow');
  return tags;
}

function chunkMarkdownFile(filePath, fileName) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  let docTitle = fileName;
  let currentHeading = 'Overview';
  let buffer = [];
  const chunks = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    if (!content || content.length < 40) {
      buffer = [];
      return;
    }
    chunks.push({
      id: `${fileName.replace(/\.md$/, '')}::${chunks.length + 1}`,
      source: `knowledge/${fileName}`,
      docTitle,
      section: currentHeading,
      tags: inferTags(fileName, currentHeading, content),
      wordCount: content.split(/\s+/).length,
      text: content,
    });
    buffer = [];
  };

  for (const line of lines) {
    if (line.startsWith('# ')) {
      docTitle = line.slice(2).trim();
      continue;
    }
    if (line.startsWith('## ')) {
      flush();
      currentHeading = line.slice(3).trim();
      continue;
    }
    buffer.push(line);
  }
  flush();
  return chunks;
}

function buildIndex() {
  const mdFiles = fs
    .readdirSync(__dirname)
    .filter((f) => f.endsWith('.md'))
    .sort();

  const rawChunks = [];
  for (const file of mdFiles) {
    rawChunks.push(...chunkMarkdownFile(path.join(__dirname, file), file));
  }

  // Document frequency across chunks
  const df = new Map();
  const tokenizedDocs = rawChunks.map((c) => {
    const weightedText = `${c.docTitle} ${c.section} ${c.section} ${c.tags.join(' ')} ${c.text}`;
    const tokens = tokenize(weightedText);
    const seen = new Set(tokens);
    for (const tok of seen) {
      df.set(tok, (df.get(tok) || 0) + 1);
    }
    return tokens;
  });

  const N = rawChunks.length;
  const idf = {};
  for (const [tok, count] of df.entries()) {
    idf[tok] = Number((Math.log((N + 1) / (count + 1)) + 1).toFixed(4));
  }

  // Sparse normalized TF-IDF vectors (compatible with offline cosine search & external vector DB export)
  const documents = rawChunks.map((chunk, idx) => {
    const tokens = tokenizedDocs[idx];
    const tf = new Map();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) || 0) + 1);
    }
    const vec = {};
    let normSq = 0;
    for (const [tok, count] of tf.entries()) {
      const weight = (1 + Math.log(count)) * (idf[tok] || 1);
      vec[tok] = weight;
      normSq += weight * weight;
    }
    const norm = Math.sqrt(normSq) || 1;
    for (const tok of Object.keys(vec)) {
      vec[tok] = Number((vec[tok] / norm).toFixed(5));
    }

    return {
      ...chunk,
      vector: vec,
    };
  });

  const store = {
    version: 1,
    generatedAt: new Date().toISOString(),
    embeddingType: 'normalized-sparse-tfidf-v1',
    chunkCount: documents.length,
    vocabularySize: Object.keys(idf).length,
    idf,
    documents,
  };

  fs.writeFileSync(OUT_FILE, JSON.stringify(store, null, 2), 'utf8');
  console.log(
    `Built ${OUT_FILE}: ${store.chunkCount} chunks across ${mdFiles.length} knowledge files (${store.vocabularySize} terms).`
  );
}

buildIndex();
