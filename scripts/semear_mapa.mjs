/**
 * Carrega o mapa de anonimização para a tabela `anonimizacao`.
 *
 *   node scripts/semear_mapa.mjs
 *
 * Lê de um arquivo local que NÃO é versionado. O caminho padrão é
 * `mapa-anonimizacao.local.json` na raiz, e pode ser trocado por MAPA_LOCAL.
 *
 * Por que o mapa vive no banco e não em arquivo de código:
 *
 * O arquivo É a chave de re-identificação, porque cada par liga o termo real ao
 * fictício. Versioná-lo num repositório público entregaria o dicionário completo.
 * A primeira tentativa foi deixá-lo em arquivo dentro da pasta da função e apenas
 * ignorá-lo no git. Isso não resolve: o código passa a importar um arquivo que não
 * existe no repositório, então quem clona não roda, e o segredo continua em disco
 * ao lado do código, a um `git add -f` de ser publicado.
 *
 * A lição é que o mapa é segredo. Segredo não vive em arquivo de código, nem
 * versionado nem ignorado. No banco ele fica fora do repositório, com uma única
 * fonte para os dois consumidores, e sob RLS sem política, que nega tudo.
 */

import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const ORIGEM = process.env.MAPA_LOCAL ?? join(RAIZ, 'mapa-anonimizacao.local.json')

await carregarEnv()
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY no .env.')
  process.exit(1)
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

let bruto
try {
  bruto = JSON.parse(await readFile(ORIGEM, 'utf8'))
} catch (e) {
  console.error(`Não consegui ler ${ORIGEM}`)
  console.error('Este arquivo é local e não versionado. Veja')
  console.error('supabase/functions/chat/anonimizar.exemplo.json para a estrutura.')
  process.exit(1)
}

// Entradas com chave iniciando em _ são notas, não termos.
const brutos = (bruto.termos ?? []).filter(([de]) => !de.startsWith('_'))
if (!brutos.length) {
  console.error('Nenhum termo encontrado. Abortando para não esvaziar a tabela.')
  process.exit(1)
}

// Deduplica. A tabela tem unique em `de`, e o mapa acumulou repetição ao ganhar as
// variantes de concordância. Repetição com o MESMO destino é inofensiva; com
// destino diferente é ambiguidade real e vale abortar, porque o resultado
// dependeria da ordem.
const porTermo = new Map()
const conflitos = []
for (const [de, para] of brutos) {
  if (porTermo.has(de) && porTermo.get(de) !== para) {
    conflitos.push(`"${de}" aponta para "${porTermo.get(de)}" e para "${para}"`)
  }
  if (!porTermo.has(de)) porTermo.set(de, para)
}

if (conflitos.length) {
  console.error(`${conflitos.length} termo(s) com destinos conflitantes:`)
  conflitos.forEach((c) => console.error('  ' + c))
  console.error('\nResolva no arquivo de origem. Abortando.')
  process.exit(1)
}

const duplicadas = brutos.length - porTermo.size
if (duplicadas) console.log(`${duplicadas} repetição(ões) idêntica(s) removida(s).`)

const termos = [...porTermo].map(([de, para]) => [de, para])

const { error: erroLimpeza } = await db.from('anonimizacao').delete().not('id', 'is', null)
if (erroLimpeza) throw new Error(`Falha ao limpar: ${erroLimpeza.message}`)

const { error } = await db
  .from('anonimizacao')
  .insert(termos.map(([de, para]) => ({ de, para })))
if (error) throw error

console.log(`${termos.length} termos carregados em anonimizacao.`)
console.log('A ordenação por tamanho é aplicada pelos consumidores, não aqui.')

async function carregarEnv() {
  try {
    const texto = await readFile(join(RAIZ, '.env'), 'utf8')
    for (const linha of texto.split('\n')) {
      const m = linha.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  } catch {}
}
