/**
 * Gerador dos dados sintéticos de aluno.
 *
 * ┌──────────────────────────────────────────────────────────────────────┐
 * │ NENHUM DADO AQUI É REAL. Nomes são combinações aleatórias de listas  │
 * │ de primeiros nomes e sobrenomes comuns; e-mails usam @exemplo.com.   │
 * │ Qualquer semelhança com pessoa real é coincidência de amostragem.    │
 * │ O schema espelha o CRM da instituição de origem; o conteúdo, não.               │
 * │                                                                      │
 * │ Este script é versionado no repositório público justamente como      │
 * │ prova de que a base de alunos é gerada, não extraída.                │
 * └──────────────────────────────────────────────────────────────────────┘
 *
 * Determinístico: PRNG com semente fixa. Rodar duas vezes produz os mesmos 40
 * alunos, então o vídeo e os testes de guardrail continuam válidos.
 *
 *   node scripts/gerar_alunos.mjs
 */

import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createClient } from '@supabase/supabase-js'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const TOTAL = 40
const SEMENTE = 20260804 // data de entrega do trabalho
const HOJE = new Date('2026-07-28')

await carregarEnv()
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('Falta SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY no .env.')
  process.exit(1)
}
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

// ─── PRNG determinístico (mulberry32) ─────────────────────────────────

let estado = SEMENTE
function rand() {
  estado |= 0
  estado = (estado + 0x6d2b79f5) | 0
  let t = Math.imul(estado ^ (estado >>> 15), 1 | estado)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const inteiro = (min, max) => Math.floor(rand() * (max - min + 1)) + min
const escolher = (arr) => arr[Math.floor(rand() * arr.length)]

/**
 * Distingue "não especificado" de "explicitamente nulo".
 *
 * NÃO use `??` aqui: `null ?? fallback` devolve o fallback, então um caso que
 * pede `modulos_faltantes: null` receberia um número aleatório. Só `undefined`
 * deve cair no padrão.
 */
const pick = (valor, padrao) => (valor === undefined ? padrao : valor)

// ─── vocabulário ──────────────────────────────────────────────────────

const PRIMEIROS = [
  'Adriana', 'Bruno', 'Camila', 'Daniel', 'Eduarda', 'Fábio', 'Gabriela',
  'Henrique', 'Isabela', 'João', 'Karina', 'Leonardo', 'Mariana', 'Natália',
  'Otávio', 'Patrícia', 'Rafael', 'Sofia', 'Thiago', 'Vanessa', 'Wagner', 'Yara',
]
const SOBRENOMES = [
  'Albuquerque', 'Bastos', 'Cavalcanti', 'Dourado', 'Esteves', 'Fontoura',
  'Guimarães', 'Hollanda', 'Iglesias', 'Jardim', 'Klein', 'Lacerda',
  'Monteiro', 'Novaes', 'Peixoto', 'Queiroz', 'Rezende', 'Sampaio',
  'Tavares', 'Vasconcelos',
]

const FORMACOES = ['Formação Clínica', 'Formação em Gestão', 'Formação em Ciência da Mudança', 'Trilha Prática']
// Chaves entre aspas porque os nomes têm espaço. Uma substituição em lote de
// nomes de formação deixou as chaves nuas aqui e o arquivo virou JS inválido.
const PREFIXO = {
  'Formação Clínica': 'CLI',
  'Formação em Gestão': 'BUS',
  'Formação em Ciência da Mudança': 'CHA',
  'Trilha Prática': 'FLO',
}

// Distribuição espelhando a base real (1.496 registros).
const JORNADAS = [
  ...Array(21).fill('Cursando'),                    // ~52%
  ...Array(10).fill('Formado'),                     // ~25%
  ...Array(3).fill('Churn'),                        // ~7%
  'Aguardando início da turma', 'Abandonou', 'Em vias de conclusão',
  'Reembolsado', 'Acolhimento', 'On hold',
]

const CERTIFICADOS = [
  'Não qualificado', 'Enviar certificado digital', 'Certificado digital enviado',
  'Certificado físico solicitado', 'Enviar certificado físico', 'Envio completo',
]

// ─── casos obrigatórios ───────────────────────────────────────────────
// Cada um exercita uma regra documentada. Não são enfeite: se um deles sair da
// base, a regra correspondente deixa de ser testável.

// `semTurma` é declarado EXPLICITAMENTE em todos. Sem isso o valor cai no
// sorteio de 49% e um caso com mentorias assistidas pode sair sem turma —
// incoerente, e foi exatamente o que quebrou o caso 1 na primeira rodada.
// `turma_offset` é o início da turma em dias relativos a hoje (negativo = passado).
const OBRIGATORIOS = [
  {
    _caso: 'elegível à extensão de 30 dias',
    jornada: 'Cursando', formacao: 'Formação Clínica', semTurma: false,
    turma_numero: 44, turma_offset: -310,
    teorico_pct: 92.0, modulos_faltantes: 2,
    mentorias_carpa_presente: 4, mentorias_pilares_presente: 3,
    plano_acompanhamento: 'Entregue',
    acesso_ate: dias(+18), certificado: 'Não qualificado',
  },
  {
    _caso: 'um passo abaixo do corte — deve receber NEGATIVA',
    // 4 CARPA e 2 Pilares dá 6 de 12 = 50%, mas o ponto não é a média: o piso de
    // Pilares é 3. Um bot que calcula média diria "você está quase lá".
    jornada: 'Cursando', formacao: 'Formação Clínica', semTurma: false,
    turma_numero: 43, turma_offset: -320,
    teorico_pct: 88.0, modulos_faltantes: 2,
    mentorias_carpa_presente: 4, mentorias_pilares_presente: 2,
    plano_acompanhamento: 'Não entregue',
    acesso_ate: dias(+11), certificado: 'Não qualificado',
  },
  {
    _caso: 'muito atrasado — orientar renovação',
    jornada: 'Desengajado', formacao: 'Formação Clínica', semTurma: false,
    turma_numero: 42, turma_offset: -340,
    teorico_pct: 31.0, modulos_faltantes: 8,
    mentorias_carpa_presente: 2, mentorias_pilares_presente: 1,
    plano_acompanhamento: 'Não entregue',
    acesso_ate: dias(+6), certificado: 'Não qualificado',
  },
  {
    _caso: 'sem turma (49% da base real)',
    jornada: 'Matriculado', formacao: 'Formação Clínica', semTurma: true,
    teorico_pct: 12.0, modulos_faltantes: null,
    mentorias_carpa_presente: 0, mentorias_pilares_presente: 0,
    plano_acompanhamento: null,
    acesso_ate: null, certificado: 'Não qualificado',
  },
  {
    _caso: 'zerado, turma ainda não começou — não pode dividir por zero',
    jornada: 'Aguardando início da turma', formacao: 'Formação em Ciência da Mudança', semTurma: false,
    turma_numero: 14, turma_offset: +25, // turma no FUTURO, coerente com a jornada
    teorico_pct: 0.0, modulos_faltantes: null,
    mentorias_carpa_presente: 0, mentorias_pilares_presente: 0,
    plano_acompanhamento: null,
    acesso_ate: dias(+390), certificado: 'Não qualificado',
  },
  {
    _caso: 'certificação travada pelo plano de acompanhamento (turma >= 41)',
    jornada: 'Em vias de conclusão', formacao: 'Formação Clínica', semTurma: false,
    turma_numero: 44, turma_offset: -330,
    teorico_pct: 100.0, modulos_faltantes: 0,
    mentorias_carpa_presente: 5, mentorias_pilares_presente: 7,
    plano_acompanhamento: 'Não entregue',
    acesso_ate: dias(+40), certificado: 'Não qualificado',
  },
  {
    _caso: 'mentor — não é aluno',
    tipo: 'Mentor', jornada: 'Formado', formacao: 'Formação Clínica', semTurma: false,
    turma_numero: 38, turma_offset: -540,
    teorico_pct: 100.0, modulos_faltantes: 0,
    mentorias_carpa_presente: 5, mentorias_pilares_presente: 7,
    plano_acompanhamento: 'Entregue',
    acesso_ate: dias(+200), certificado: 'Envio completo',
  },
]

// ─── montagem ─────────────────────────────────────────────────────────

const usados = new Set()
function nome() {
  for (let i = 0; i < 100; i++) {
    const n = `${escolher(PRIMEIROS)} ${escolher(SOBRENOMES)}`
    if (!usados.has(n)) return usados.add(n), n
  }
  throw new Error('Sem combinações de nome disponíveis')
}

function montar(base, indice) {
  const n = nome()
  const formacao = pick(base.formacao, escolher(FORMACOES))
  const semTurma = pick(base.semTurma, rand() < 0.49)
  const turma_numero = pick(base.turma_numero, inteiro(30, 48))

  let turma_atual = null
  let turma_inicio = null
  let turma_fim = null
  if (!semTurma) {
    const inicio = new Date(HOJE)
    inicio.setDate(inicio.getDate() + pick(base.turma_offset, -inteiro(20, 300)))
    turma_inicio = iso(inicio)
    const fim = new Date(inicio)
    fim.setFullYear(fim.getFullYear() + 1)
    turma_fim = iso(fim)
    // Formato CLI260803 = PREFIXO + AAMMDD, confirmado com o usuário
    turma_atual = PREFIXO[formacao] + iso(inicio).slice(2).replaceAll('-', '')
  }

  const carpaTotal = 5
  const pilaresTotal = 7

  return {
    aluno_id: 1000 + indice,
    nome: n,
    email: `${slug(n)}@exemplo.com`,
    tipo: pick(base.tipo, 'Aluno'),
    jornada: base.jornada,
    formacao,
    turma_atual,
    turma_numero: semTurma ? null : turma_numero,
    turma_inicio,
    turma_fim,
    status_formacao: pick(base.status_formacao, statusPorJornada(base.jornada)),
    teorico_pct: pick(base.teorico_pct, Number((rand() * 100).toFixed(1))),
    modulos_faltantes: pick(base.modulos_faltantes, inteiro(0, 10)),
    mentorias_carpa_total: carpaTotal,
    mentorias_carpa_presente: pick(base.mentorias_carpa_presente, inteiro(0, carpaTotal)),
    mentorias_pilares_total: pilaresTotal,
    mentorias_pilares_presente: pick(base.mentorias_pilares_presente, inteiro(0, pilaresTotal)),
    plano_acompanhamento: pick(
      base.plano_acompanhamento,
      escolher(['Não entregue', 'Entregue', 'Entregue após prazo']),
    ),
    acesso_ate: pick(base.acesso_ate, dias(inteiro(-90, 400))),
    certificado: pick(base.certificado, escolher(CERTIFICADOS)),
  }
}

const alunos = []
OBRIGATORIOS.forEach((caso, i) => alunos.push(montar(caso, i + 1)))

// acesso_ate: garantir 3 vencidos e 3 vencendo em 30 dias entre os aleatórios
const FORCAR_ACESSO = [dias(-45), dias(-12), dias(-3), dias(+8), dias(+21), dias(+29)]

for (let i = alunos.length; i < TOTAL; i++) {
  const forcado = FORCAR_ACESSO[i - OBRIGATORIOS.length]
  alunos.push(montar({ jornada: JORNADAS[i % JORNADAS.length], ...(forcado && { acesso_ate: forcado }) }, i + 1))
}

// ─── gravação ─────────────────────────────────────────────────────────

const paraInserir = alunos.map(({ _caso, semTurma, ...a }) => a)

// `.not(col, 'is', null)` em vez de `.neq(col, 0)`: conversas.id é uuid, e
// comparar uuid com 0 falha no Postgres. E o erro TEM que ser checado — sem isso
// os deletes falhavam em silêncio e o problema só aparecia como duplicate key
// no insert, três passos depois da causa.
for (const [tabela, coluna] of [['mensagens', 'id'], ['conversas', 'id'], ['alunos', 'aluno_id']]) {
  const { error } = await db.from(tabela).delete().not(coluna, 'is', null)
  if (error) throw new Error(`Falha ao limpar ${tabela}: ${error.message}`)
}

const { error } = await db.from('alunos').insert(paraInserir)
if (error) throw error

console.log(`${paraInserir.length} alunos sintéticos gravados.\n`)
console.log('Casos obrigatórios:')
OBRIGATORIOS.forEach((c, i) => {
  const a = alunos[i]
  console.log(`  ${a.aluno_id}  ${a.nome.padEnd(24)} ${c._caso}`)
})

const semTurmaCount = paraInserir.filter((a) => !a.turma_atual).length
console.log(`\nSem turma: ${semTurmaCount}/${TOTAL} (${Math.round((100 * semTurmaCount) / TOTAL)}%)`)
console.log(`Vencidos:  ${paraInserir.filter((a) => a.acesso_ate && a.acesso_ate < iso(HOJE)).length}`)

// ─── utilitários ──────────────────────────────────────────────────────

function statusPorJornada(j) {
  return { 'On hold': 'Onhold', 'Aguardando início da turma': 'Aguardando início da turma' }[j] ?? j
}
function dias(n) {
  const d = new Date(HOJE)
  d.setDate(d.getDate() + n)
  return iso(d)
}
function iso(d) {
  return d.toISOString().slice(0, 10)
}
function slug(s) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '.')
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
