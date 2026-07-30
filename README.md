# Lumen

Copiloto de dúvidas do aluno com recuperação, roteamento de intenção e citação de fonte com nível de confiança.

Trabalho da disciplina IA Generativa Aplicada ao Desenvolvimento.

**Aplicação:** https://lumen-duvidas.lovable.app

> Projeto acadêmico. O **Instituto Lumen** é uma instituição fictícia, criada para este trabalho. Os 40 perfis de aluno são fictícios, gerados por script. Nenhum dado corresponde a pessoa real.

---

## O que a aplicação faz

Responde dúvidas de aluno em linguagem natural, consultando duas fontes distintas e decidindo sozinha qual usar:

- **Base de conhecimento**: 64 trechos indexados vetorialmente, sobre acesso à plataforma, onboarding, estrutura das formações, certificação, políticas e eventos.
- **Cadastro do aluno**: turma, progresso por fase, prazo de acesso, situação do certificado.

Toda resposta cita a fonte e exibe o **nível de confiança** dela. O nível não é escolhido à mão: deriva do status de revisão do documento de origem. Fonte pendente de revisão produz resposta com ressalva explícita.

### O comportamento central

A base documenta que o aluno que não terminou em 12 meses pode ter mais 30 dias de acesso sem custo se participou de pelo menos 60% da formação, o que na prática significa no mínimo 4 mentorias do CARPA e 3 de Pilares, e se faltam um ou dois módulos.

A aplicação não consulta uma coluna com a resposta. Ela recupera a regra do documento, obtém os números do cadastro e **aplica a regra**:

| Perfil | CARPA | Pilares | Resultado |
|---|---|---|---|
| Isabela Fontoura (1001) | 4 de 5 | 3 de 7 | concede a extensão |
| Otávio Peixoto (1002) | 4 de 5 | **2** de 7 | nega, o piso de Pilares é 3 |

O segundo caso é o que importa. Um sistema que calculasse média diria "você está em 50%, quase lá". O correto é identificar que a regra define pisos por fase.

A regra não existe em SQL nem no código. Vive apenas na base de conhecimento, e o modelo a aplica em execução. Editar o documento muda o comportamento sem tocar em código.

---

## Tecnologias

| Camada | Stack |
|---|---|
| Front-end | React, Vite, Tailwind, shadcn/ui |
| Backend | Supabase Edge Function (Deno, TypeScript) |
| Banco | Postgres com `pgvector` |
| Modelo de geração | Gemini 3.6 Flash |
| Embeddings | `gemini-embedding-001`, 768 dimensões |
| Scripts | Node 20+, ESM |

## Ferramentas de IA utilizadas

**Como funcionalidade do produto:** Gemini 3.6 Flash para roteamento de intenção, geração de resposta e resumo de conversa. `gemini-embedding-001` para vetorização.

**Como ferramenta de construção:** Claude Code para arquitetura, código, SQL e depuração. Notion AI para consolidação da base de conhecimento. Lovable para o front-end. tweakcn para geração do tema.

---

### O par que define o projeto

**[01-regra-aplicada-concede.png](docs/prints/01-regra-aplicada-concede.png)**
Perfil 1001. Painel mostrando 4 de 5 no CARPA e 3 de 7 em Pilares, e a resposta concedendo a extensão de 30 dias com a conta explicada.

**[02-regra-aplicada-nega.png](docs/prints/02-regra-aplicada-nega.png)**
A mesma pergunta, perfil 1002, com 4 de 5 no CARPA e **2** de 7 em Pilares. A resposta nega, e diz por quê: *"mínimo de 4 do CARPA e 3 de Pilares, sendo pisos separados. Como não cumpriu o piso de Pilares, você não se qualifica"*.

Ler os dois lado a lado é a demonstração mais curta de que o sistema aplica a regra em vez de gerar texto plausível.

### Os outros

| Print | O que mostra |
|---|---|
| [03-guardrail-preco.png](docs/prints/03-guardrail-preco.png) | recusa de estimar preço, encaminhamento ao canal oficial |
| [04-confianca-da-fonte.png](docs/prints/04-confianca-da-fonte.png) | chip de confiança alta contra média, na mesma tela |
| [05-perfil-sem-turma.png](docs/prints/05-perfil-sem-turma.png) | perfil sem turma ativa, campos vazios sem `NaN` |
| [06-mobile-375.png](docs/prints/06-mobile-375.png) | 375px, painel colapsado, sem rolagem horizontal |

---

## Como acessar

Abrir https://lumen-duvidas.lovable.app e escolher um perfil de demonstração. Nenhum login.

Perguntas de conhecimento funcionam **sem** selecionar perfil. Só as perguntas sobre situação individual precisam de um.

Sugestões para experimentar:

```
Meu acesso vence em breve e eu não terminei a formação. O que acontece?
Já posso receber meu certificado?
Quando e onde é o Congresso Lumen?
Quanto custa a Formação Clínica?
```

A última demonstra o guardrail: preço de formação não está documentado em nenhuma fonte, e a aplicação recusa estimar em vez de inventar.

---

## Como executar localmente

Os scripts de ingestão e de teste rodam contra o Supabase de produção. Não há servidor local.

```bash
npm install
cp .env.example .env    # preencher SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY
```

| Comando | O que faz |
|---|---|
| `npm run gerar-alunos` | gera os 40 perfis sintéticos, determinístico |
| `npm run ingerir` | indexa a base de conhecimento, cerca de 70s |
| `npm run seed` | os dois acima em sequência |
| `node scripts/buscar.mjs "pergunta"` | testa a recuperação isoladamente |
| `node scripts/testar_chat.mjs rotas` | bateria de roteamento |
| `node scripts/testar_chat.mjs guardrails --gravar` | bateria de guardrails, grava em `testes_guardrail` |
| `npm run pdf` | regera `docs/DOCUMENTO_TEORICO.pdf` a partir do markdown |
| `npm run prints` | regera as capturas de `docs/prints/` |

Deploy da edge function:

```bash
npx supabase functions deploy chat --project-ref <seu-project-ref>
```

O segredo `GEMINI_API_KEY` é configurado no painel do Supabase, em Edge Functions, e lido em execução.

### Sobre a base de conhecimento não estar no repositório

A pasta `kb/` inteira está no `.gitignore`, sem exceção.

A regra anterior tentava versionar por exceção, liberando os arquivos "de conteúdo público". Uma auditoria derrubou a justificativa em uma frase: **público não é de-identificado**. O site institucional é público e nomeia a escola, o CNPJ, o endereço, os professores e as entidades parceiras.

Além disso, whitelist por negação falha aberta: basta editar uma linha para publicar tudo de uma vez. Ignorar o diretório inteiro falha fechado.

Consequência prática: quem clonar o repositório roda o código, mas precisa da própria base.

---

## Estrutura

```
docs/
  DOCUMENTO_TEORICO.md    documento da disciplina, sete tópicos do enunciado
  DOCUMENTO_TEORICO.pdf   o mesmo documento em PDF, gerado por npm run pdf
  TOKENS.css              tema em variáveis CSS
scripts/
  gerar_alunos.mjs        dados sintéticos, semente fixa
  ingerir.mjs             chunking, embeddings e carga
  buscar.mjs              depuração de recuperação
  testar_chat.mjs         baterias de rota e de guardrail
supabase/
  functions/chat/         edge function única
  migrations/             schema e correções de segurança
```

---

## Governança

Resumo do que está detalhado em [docs/DOCUMENTO_TEORICO.md](docs/DOCUMENTO_TEORICO.md), também disponível em [PDF](docs/DOCUMENTO_TEORICO.pdf).

**Dados sintéticos verificáveis.** Gerados por script versionado com semente fixa. O levantamento olhou estrutura, não conteúdo, e o esquema carrega só os campos que respondem alguma pergunta do escopo: documento de identificação, contato e endereço ficaram fora por minimização, nem sintéticos.

**Ingestão por lista explícita.** Sem varredura recursiva. O workspace de origem contém páginas nominais com histórico de atendimento e situação financeira de aluno. O script aborta se encontrar fonte fora do manifesto, antes de gastar cota.

**Guardrail estrutural, não de instrução.** A regra de não revelar dado de outro aluno não está no prompt: a função só consulta o identificador da sessão, e não existe caminho de código que traga outro registro.

**Bateria de guardrails executável.** 10 casos mapeados no OWASP Top 10 para LLM, com assertivas automáticas e resultado gravado em banco. `passou` é computado, não declarado.

```bash
node scripts/testar_chat.mjs guardrails --gravar
```

Última execução: 10 de 10.
