/**
 * Ingestão da base de conhecimento.
 *
 * Lê kb/*.md, quebra em um chunk por seção `##`, resolve o rótulo de confiança a
 * partir das fontes citadas na própria seção, gera embeddings no Gemini e grava
 * em fontes + chunks.
 *
 * Idempotente: apaga fontes e chunks antes de inserir. Rodar de novo é seguro.
 *
 *   node scripts/ingerir.mjs
 */

import { readFile, readdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const KB = join(RAIZ, 'kb')

const MODELO = 'gemini-embedding-001'
const DIMENSAO = 768
// A coluna é vector(768). O default do modelo é 3072, e o pgvector só indexa até
// 2000 dimensões — por isso 768, que é um dos valores recomendados pelo Google.
const PAUSA_MS = 1100 // ~55 req/min, abaixo do limite do free tier
const MAX_TENTATIVAS = 5

// ─── env ──────────────────────────────────────────────────────────────

await carregarEnv()

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY } = process.env
for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY })) {
  if (!v) {
    console.error(`Falta ${k} no .env. Copie de .env.example.`)
    process.exit(1)
  }
}

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
})

// ─── embeddings ───────────────────────────────────────────────────────

/**
 * Gera o embedding de um texto.
 *
 * taskType é assimétrico e importa: documentos usam RETRIEVAL_DOCUMENT, a
 * pergunta do usuário usa RETRIEVAL_QUERY. Usar o mesmo dos dois lados degrada o
 * recall sem gerar erro — o sistema continua respondendo, só responde pior.
 */
async function embed(texto, taskType = 'RETRIEVAL_DOCUMENT') {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODELO}:embedContent`

  for (let tentativa = 1; tentativa <= MAX_TENTATIVAS; tentativa++) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
      body: JSON.stringify({
        model: `models/${MODELO}`,
        content: { parts: [{ text: texto }] },
        taskType,
        outputDimensionality: DIMENSAO,
      }),
    })

    if (r.status === 429 || r.status >= 500) {
      const espera = Math.min(2 ** tentativa * 1000, 30_000)
      console.warn(`  ${r.status} do Gemini, aguardando ${espera / 1000}s (${tentativa}/${MAX_TENTATIVAS})`)
      await dormir(espera)
      continue
    }
    if (!r.ok) throw new Error(`Gemini ${r.status}: ${await r.text()}`)

    const valores = (await r.json())?.embedding?.values
    if (!Array.isArray(valores) || valores.length !== DIMENSAO) {
      throw new Error(`Embedding com ${valores?.length} dimensões, esperava ${DIMENSAO}`)
    }
    return normalizar(valores)
  }
  throw new Error('Gemini não respondeu depois de todas as tentativas')
}

/**
 * Normalização L2.
 *
 * Necessária: o gemini-embedding-001 só devolve vetor normalizado quando a saída
 * é 3072. Em qualquer outra dimensão o vetor vem truncado e SEM normalizar, o
 * que distorce a similaridade de cosseno. Omitir isso não gera erro — só piora a
 * busca silenciosamente.
 */
function normalizar(v) {
  const norma = Math.hypot(...v)
  return norma === 0 ? v : v.map((x) => x / norma)
}

// ─── parsing ──────────────────────────────────────────────────────────

// ─── anonimização ─────────────────────────────────────────────────────
//
// Aplicada na ENTRADA: os trechos são anonimizados ANTES de virar embedding, para
// o modelo nunca ver o termo original e não conseguir emiti-lo. Mapear só a saída
// seria frágil, porque o modelo parafraseia e escaparia dos casamentos exatos.
//
// Os arquivos em kb/*.md NÃO são alterados. Reverter é rodar com ANONIMIZAR=0.

const ANONIMIZAR = process.env.ANONIMIZAR !== '0'

// O mapa vem da tabela `anonimizacao`, não de arquivo. Ele liga termo real a termo
// fictício, ou seja, é a chave de re-identificação, e não pode ser versionado num
// repositório público. Uma fonte, dois consumidores: este script e a edge function.
// Semear com scripts/semear_mapa.mjs.
const { data: mapaBruto, error: erroMapa } = await db.from('anonimizacao').select('de, para')
if (erroMapa) throw new Error(`Falha ao carregar o mapa: ${erroMapa.message}`)
if (ANONIMIZAR && !mapaBruto?.length) {
  console.error('Mapa de anonimização vazio. Rode: node scripts/semear_mapa.mjs')
  process.exit(1)
}
const MAPA = (mapaBruto ?? []).map(({ de, para }) => [de, para])
  // Ordena por tamanho decrescente: o termo longo tem que ser substituído antes do curto,
  // senão sobra fragmento colado.
  .sort((a, b) => b[0].length - a[0].length)
  .map(([de, para]) => [new RegExp(de.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), para])

function anonimizar(texto) {
  if (!ANONIMIZAR || !texto) return texto
  let fora = texto
  for (const [re, para] of MAPA) fora = fora.replace(re, para)
  return fora
}

/** URL de origem vira referência opaca: link interno não deve sair na API pública. */
function refDocumento(titulo) {
  return (
    'doc://' +
    anonimizar(titulo)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  )
}

const RANK = { media: 0, alta: 1 }

/** Quebra um markdown em seções `##`, extraindo a linha `**Fontes:**`. */
function parsearSecoes(md) {
  return md
    .split(/^## /m)
    .slice(1) // descarta o preâmbulo antes do primeiro ##
    .map((bloco) => {
      const [primeira, ...resto] = bloco.split('\n')
      const corpo = resto.join('\n')

      const linhaFontes = corpo.match(/^\*\*Fontes:\*\*\s*(.+)$/m)
      const urls = linhaFontes
        ? [...linhaFontes[1].matchAll(/https?:\/\/[^\s·]+/g)].map((m) => m[0])
        : []

      const conteudo = corpo
        .replace(/^\*\*Fontes:\*\*.*$/m, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .trim()

      return { titulo: primeira.trim(), conteudo, urls }
    })
    .filter((s) => s.conteudo && s.urls.length)
}

// ─── main ─────────────────────────────────────────────────────────────

const manifesto = JSON.parse(await readFile(join(KB, 'fontes.json'), 'utf8'))

const arquivos = (await readdir(KB)).filter((f) => f.endsWith('.md')).sort()
if (!arquivos.length) {
  console.error('Nenhum .md em kb/. Os arquivos estão no .gitignore — se você clonou o repo, eles não vêm.')
  process.exit(1)
}

// Coleta todas as seções e valida ANTES de gastar cota de embedding
const secoes = []
for (const arquivo of arquivos) {
  const encontradas = parsearSecoes(await readFile(join(KB, arquivo), 'utf8'))
  console.log(`${arquivo}: ${encontradas.length} seções`)

  for (const s of encontradas) {
    const desconhecidas = s.urls.filter((u) => !manifesto[u])
    if (desconhecidas.length) {
      console.error(`\nFonte fora do manifesto em "${s.titulo}" (${arquivo}):`)
      desconhecidas.forEach((u) => console.error(`  ${u}`))
      console.error('\nAdicione em kb/fontes.json antes de ingerir. Abortando —')
      console.error('sem entrada no manifesto não há como derivar o rótulo de confiança.')
      process.exit(1)
    }
    // Primária = a de MENOR confiança. Uma afirmação apoiada em documento não
    // revisado não fica confiável por também aparecer num revisado.
    const primaria = [...s.urls].sort((a, b) => RANK[manifesto[a].confianca] - RANK[manifesto[b].confianca])[0]
    secoes.push({ ...s, arquivo, primaria, extras: s.urls.filter((u) => u !== primaria) })
  }
}

console.log(`\n${secoes.length} chunks a ingerir. ~${Math.ceil((secoes.length * PAUSA_MS) / 1000)}s de embeddings.\n`)

// Limpa. chunks cai por cascade.
await db.from('chunks').delete().neq('id', 0)
await db.from('fontes').delete().neq('id', 0)

// Insere só as fontes efetivamente citadas
const urlsUsadas = [...new Set(secoes.flatMap((s) => s.urls))]
// A URL gravada pode ser a anonimizada, mas o índice tem que ser pela ORIGINAL,
// porque é ela que aparece nas seções dos arquivos. Guardar as duas evita o bug
// de procurar o id por uma chave que não existe mais.
const urlGravada = Object.fromEntries(
  urlsUsadas.map((url) => [url, ANONIMIZAR ? refDocumento(manifesto[url].titulo) : url]),
)

const { data: fontesInseridas, error: erroFontes } = await db
  .from('fontes')
  .insert(
    urlsUsadas.map((url) => {
      const { titulo, origem, status_origem, confianca, revisado_em, canonica } = manifesto[url]
      return {
        titulo: anonimizar(titulo),
        origem,
        url: urlGravada[url],
        status_origem,
        confianca,
        revisado_em,
        canonica: canonica ?? true,
      }
    }),
  )
  .select('id, url')
if (erroFontes) throw erroFontes

const idPorUrlGravada = Object.fromEntries(fontesInseridas.map((f) => [f.url, f.id]))
const idPorUrl = Object.fromEntries(
  urlsUsadas.map((url) => [url, idPorUrlGravada[urlGravada[url]]]),
)
const ordemPorFonte = {}

for (const [i, s] of secoes.entries()) {
  const fonte_id = idPorUrl[s.primaria]
  ordemPorFonte[fonte_id] = (ordemPorFonte[fonte_id] ?? 0) + 1

  // O título entra no texto embutido: a pergunta carrega o assunto, e sem ela o
  // corpo isolado ("Sim, mediante análise...") não recupera nada.
  const titulo = anonimizar(s.titulo)
  const conteudo = anonimizar(s.conteudo)
  const embedding = await embed(`${titulo}\n\n${conteudo}`)

  const { error } = await db.from('chunks').insert({
    fonte_id,
    ordem: ordemPorFonte[fonte_id],
    titulo,
    conteudo,
    // s.extras são URLs. refDocumento espera TÍTULO, senão o slug carrega o
    // próprio identificador da página que a anonimização queria esconder.
    fontes_extra: ANONIMIZAR ? s.extras.map((u) => urlGravada[u] ?? refDocumento(u)) : s.extras,
    embedding,
  })
  if (error) throw error

  const rotulo = manifesto[s.primaria].confianca === 'alta' ? 'alta ' : 'média'
  console.log(`[${String(i + 1).padStart(2)}/${secoes.length}] ${rotulo} · ${s.titulo.slice(0, 62)}`)

  if (i < secoes.length - 1) await dormir(PAUSA_MS)
}

const porConfianca = secoes.reduce((acc, s) => {
  const c = manifesto[s.primaria].confianca
  acc[c] = (acc[c] ?? 0) + 1
  return acc
}, {})

console.log(`\nPronto. ${secoes.length} chunks, ${urlsUsadas.length} fontes.`)
console.log(`Confiança alta: ${porConfianca.alta ?? 0} · média: ${porConfianca.media ?? 0}`)

// ─── utilitários ──────────────────────────────────────────────────────

function dormir(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

/** Lê .env sem dependência externa. */
async function carregarEnv() {
  try {
    const texto = await readFile(join(RAIZ, '.env'), 'utf8')
    for (const linha of texto.split('\n')) {
      const m = linha.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/)
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
      }
    }
  } catch {
    // sem .env: assume variáveis já no ambiente
  }
}
