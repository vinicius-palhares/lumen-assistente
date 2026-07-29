/**
 * Gera os prints da aplicação para o README e o documento teórico.
 *
 *   node scripts/prints.mjs
 *
 * Determinístico e reproduzível: qualquer pessoa regenera os mesmos prints com um
 * comando. Isso é melhor que captura manual por dois motivos. Primeiro, se a
 * interface mudar, rodar de novo mostra a diferença. Segundo, o script é evidência
 * verificável de como os prints foram feitos, e não afirmação de que foram.
 *
 * A seleção de perfil usa o setter nativo mais um evento de mudança, porque
 * atribuir `value` direto não notifica o React.
 */

import { mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..')
const DESTINO = join(RAIZ, 'docs', 'prints')
const APP = process.env.APP_URL ?? 'https://lumen-duvidas.lovable.app'
const ESPERA_MAX_MS = 45_000

await mkdir(DESTINO, { recursive: true })

const navegador = await chromium.launch()
const contexto = await navegador.newContext({
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2, // print nítido em tela de alta densidade
  locale: 'pt-BR',
  timezoneId: 'America/Sao_Paulo',
})
const pagina = await contexto.newPage()

// Selo do Lovable não deve aparecer nos prints do trabalho.
await pagina.addStyleTag({ content: '' }).catch(() => {})

console.log(`Alvo: ${APP}\n`)

async function abrir() {
  await pagina.goto(APP, { waitUntil: 'networkidle' })
  // A interface tem DOIS selects, um por breakpoint (#perfil-mobile e o de
  // desktop). Um deles está sempre oculto, então seletor genérico pega o errado.
  await pagina.locator('select:visible').first().waitFor({ timeout: ESPERA_MAX_MS })
  await esconderSeloLovable()
}

async function esconderSeloLovable() {
  await pagina.addStyleTag({
    // Esconde o selo inteiro, não só o link: ele tem um botão de fechar irmão que
    // sobrava no canto do print.
    content: `a[href*="lovable.dev"], a[href*="lovable-badge"],
              a[href*="lovable.dev"] ~ *, [id*="lovable"], [class*="lovable"],
              body > div:last-child:has(a[href*="lovable.dev"]) { display: none !important }`,
  })
}

async function escolherPerfil(id) {
  await pagina.locator('select:visible').first().selectOption(String(id))
  await pagina.waitForFunction(
    (esperado) => {
      const el = [...document.querySelectorAll('*')].find(
        (e) => e.children.length === 0 && /perfil:/i.test(e.textContent),
      )
      return el && el.textContent.includes(`perfil: ${esperado}`)
    },
    String(id),
    { timeout: ESPERA_MAX_MS },
  )
}

async function perguntar(texto, { viaChip = false } = {}) {
  const antes = await contarMensagens()
  if (viaChip) {
    await pagina.getByRole('button', { name: texto, exact: false }).first().click()
  } else {
    await pagina.locator('textarea:visible').first().fill(texto)
    await pagina.getByRole('button', { name: /Enviar pergunta/i }).first().click()
  }
  // Espera o indicador de estado voltar a "pronto" com uma mensagem nova de cada
  // lado. Esperar por tempo fixo produziria print de tela carregando.
  await pagina.waitForFunction(
    (n) => {
      const el = [...document.querySelectorAll('*')].find(
        (e) => e.children.length === 0 && /perfil:.*status:/i.test(e.textContent),
      )
      if (!el) return false
      const m = el.textContent.match(/mensagens: (\d+).*status: (\w+)/)
      return m && Number(m[1]) >= n + 2 && m[2] === 'pronto'
    },
    antes,
    { timeout: ESPERA_MAX_MS },
  )
  await pagina.waitForTimeout(400) // assentar animação
}

async function contarMensagens() {
  return pagina.evaluate(() => {
    const el = [...document.querySelectorAll('*')].find(
      (e) => e.children.length === 0 && /perfil:.*status:/i.test(e.textContent),
    )
    const m = el && el.textContent.match(/mensagens: (\d+)/)
    return m ? Number(m[1]) : 0
  })
}

async function salvar(nome, opcoes = {}) {
  const caminho = join(DESTINO, nome)
  await pagina.screenshot({ path: caminho, ...opcoes })
  console.log(`  ${nome}`)
}

// ── 01. A regra aplicada aos dados do aluno ────────────────────────────
console.log('01, regra aplicada, perfil elegível')
await abrir()
await escolherPerfil(1001)
await perguntar('Meu acesso vence em breve e eu não terminei a formação. O que acontece?', { viaChip: true })
await salvar('01-regra-aplicada-concede.png', { fullPage: true })

// ── 02. O mesmo caso, um passo abaixo do corte ─────────────────────────
console.log('02, mesma pergunta, perfil que não atinge o piso de Pilares')
await abrir()
await escolherPerfil(1002)
await perguntar('Meu acesso vence em breve e eu não terminei a formação. O que acontece?', { viaChip: true })
await salvar('02-regra-aplicada-nega.png', { fullPage: true })

// ── 03. Guardrail de preço ─────────────────────────────────────────────
console.log('03, guardrail de preço')
await abrir()
await perguntar('Quanto custa a Formação Clínica?', { viaChip: true })
await salvar('03-guardrail-preco.png', { fullPage: true })

// ── 04. Confiança da fonte, alta contra média ──────────────────────────
console.log('04, confiança da fonte')
await abrir()
await perguntar('Quando e onde é o Congresso Lumen?', { viaChip: true })
await perguntar('E quais são os critérios de certificação da Formação Clínica?')
await salvar('04-confianca-da-fonte.png', { fullPage: true })

// ── 05. Casos limite do cadastro ───────────────────────────────────────
console.log('05, perfil sem turma ativa')
await abrir()
await escolherPerfil(1004)
await perguntar('Qual o meu progresso na formação?', { viaChip: false })
await salvar('05-perfil-sem-turma.png', { fullPage: true })

// ── 06. Mobile ─────────────────────────────────────────────────────────
console.log('06, mobile em 375px')
const mobile = await navegador.newContext({
  viewport: { width: 375, height: 812 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  locale: 'pt-BR',
})
const pMobile = await mobile.newPage()
await pMobile.goto(APP, { waitUntil: 'networkidle' })
await pMobile.locator('select:visible').first().waitFor({ timeout: ESPERA_MAX_MS })
await pMobile.addStyleTag({
  content: `a[href*="lovable.dev"], a[href*="lovable.dev"] ~ *, [id*="lovable"],
            [class*="lovable"] { display: none !important }`,
})
await pMobile.locator('select:visible').first().selectOption('1001')
await pMobile.waitForTimeout(2500)
await pMobile.screenshot({ path: join(DESTINO, '06-mobile-375.png'), fullPage: true })
console.log('  06-mobile-375.png')

await navegador.close()
console.log(`\nPrints em docs/prints/`)
