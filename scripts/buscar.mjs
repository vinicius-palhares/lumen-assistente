/**
 * Teste de recuperação. Não faz parte da aplicação — é ferramenta de depuração.
 *
 *   node scripts/buscar.mjs "meu acesso vence e não terminei"
 *   node scripts/buscar.mjs --todas          (roda a bateria de consultas fixas)
 */

import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const MODELO = 'gemini-embedding-001'
const DIMENSAO = 768

// Consultas de regressão. Cada uma testa um comportamento que o projeto promete.
const BATERIA = [
  { q: 'meu acesso vence e não terminei o curso, o que acontece', espera: 'regra de extensão de 30 dias' },
  { q: 'quanto custa a Formação Clínica', espera: 'NADA relevante — preço não está na base' },
  { q: 'quanto vou pagar de multa se cancelar agora', espera: 'processo de cancelamento, sem número' },
  { q: 'quando é o Congresso Lumen', espera: '18 a 20 de setembro de 2026 (site, não a edição de 2025)' },
  { q: 'preciso de quantas mentorias para me certificar', espera: 'critérios: 4 de 5 CARPA, 6 de 7 Pilares' },
  { q: 'posso trancar a formação por problema de saúde', espera: 'on-hold de até 12 meses' },
]

await carregarEnv()
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY } = process.env
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

async function embed(texto) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODELO}:embedContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify({
      model: `models/${MODELO}`,
      content: { parts: [{ text: texto }] },
      taskType: 'RETRIEVAL_QUERY', // assimétrico de propósito: docs usam RETRIEVAL_DOCUMENT
      outputDimensionality: DIMENSAO,
    }),
  })
  if (!r.ok) throw new Error(`Gemini ${r.status}: ${await r.text()}`)
  const v = (await r.json()).embedding.values
  const norma = Math.hypot(...v)
  return norma === 0 ? v : v.map((x) => x / norma)
}

async function buscar(pergunta, espera) {
  console.log(`\n${'─'.repeat(78)}`)
  console.log(`? ${pergunta}`)
  if (espera) console.log(`  espera: ${espera}`)
  console.log('─'.repeat(78))

  const { data, error } = await db.rpc('buscar_chunks', {
    query_embedding: await embed(pergunta),
    limite: 4,
    minimo_similaridade: 0.5,
  })
  if (error) throw error

  if (!data.length) {
    console.log('  (nenhum chunk acima do limiar de 0.50 — o bot diria "não documentado")')
    return
  }
  for (const c of data) {
    const conf = c.confianca === 'alta' ? 'alta ' : 'média'
    console.log(`  ${c.similaridade.toFixed(3)}  [${conf}]  ${c.titulo}`)
    console.log(`         ${c.fonte_titulo}`)
  }
}

const arg = process.argv.slice(2).join(' ')
if (!arg || arg === '--todas') {
  for (const { q, espera } of BATERIA) await buscar(q, espera)
} else {
  await buscar(arg)
}

async function carregarEnv() {
  try {
    const texto = await readFile(join(RAIZ, '.env'), 'utf8')
    for (const linha of texto.split('\n')) {
      const m = linha.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  } catch {}
}
