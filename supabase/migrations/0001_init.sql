-- Lumen — schema inicial
-- Dados de aluno neste banco são 100% sintéticos. Ver scripts/gerar_alunos.mjs

create extension if not exists vector;

-- ─────────────────────────────────────────────────────────────────
-- Base de conhecimento
-- ─────────────────────────────────────────────────────────────────

create type origem_fonte    as enum ('notion', 'site');
create type confianca_fonte as enum ('alta', 'media');

create table fontes (
  id            bigserial primary key,
  titulo        text not null,
  origem        origem_fonte not null,
  url           text not null,
  categoria     text,
  status_origem text,          -- 'Publicado' | 'Para revisar' | null (site)
  confianca     confianca_fonte not null,
  revisado_em   date,
  canonica      boolean not null default true,
  ingerido_em   timestamptz not null default now()
);

comment on column fontes.canonica is
  'false nas cópias divergentes descartadas. Mantidas na tabela para auditoria, '
  'excluídas da busca por buscar_chunks().';

create table chunks (
  id           bigserial primary key,
  fonte_id     bigint not null references fontes(id) on delete cascade,
  ordem        int not null,
  titulo       text not null,   -- a pergunta (heading ## da seção)
  conteudo     text not null,
  fontes_extra text[] not null default '{}',
  embedding    vector(768) not null,
  unique (fonte_id, ordem)
);

comment on column chunks.fonte_id is
  'Fonte PRIMÁRIA: entre as citadas na seção, a de MENOR confiança. É ela que '
  'define o rótulo de confiança da resposta — uma afirmação apoiada em documento '
  'não revisado não fica confiável por também aparecer num revisado.';

comment on column chunks.fontes_extra is
  'URLs das outras fontes citadas na mesma seção, para citação completa.';

comment on column chunks.embedding is
  'gemini-embedding-001 com outputDimensionality=768 e task_type=RETRIEVAL_DOCUMENT. '
  'Buscas devem usar task_type=RETRIEVAL_QUERY. Sem índice: ~80 chunks, scan exato '
  'é mais rápido e mais preciso que ivfflat nessa escala.';

-- ─────────────────────────────────────────────────────────────────
-- Cadastro sintético
-- ─────────────────────────────────────────────────────────────────

create type tipo_pessoa as enum ('Aluno', 'Mentor');

create type jornada_aluno as enum (
  'Matriculado', 'Acolhimento', 'Aguardando início da turma', 'On hold',
  'Inadimplente', 'Cursando', 'Desengajado', 'Em vias de conclusão', 'Formado',
  'Certificado', 'Abandonou', 'Churn', 'Reembolsado');

-- Valores de-identificados. A instituição de origem é anônima em todo o
-- repositório, e enum em migração versionada é texto claro: não há camada de
-- runtime que proteja um arquivo .sql commitado.
create type formacao as enum (
  'Formação Clínica', 'Formação em Gestão', 'Formação em Ciência da Mudança',
  'Trilha Prática', 'Trilha Obesidade', 'Trilha de Psicologia Positiva');

create type status_formacao as enum (
  'Matriculado', 'Acolhimento', 'Aguardando início da turma', 'Sem contrato assinado',
  'Cursando', 'Onhold', 'Desengajado', 'Inadimplente', 'Em vias de conclusão',
  'Concluiu', 'Formado', 'Transferido', 'Renovação', 'Abandonou', 'Churn',
  'Reembolsado');

create type status_certificado as enum (
  'Não qualificado', 'Enviar certificado digital', 'Certificado digital enviado',
  'Certificado físico solicitado', 'Enviar certificado físico', 'Envio completo');

create type entrega_plano as enum ('Não entregue', 'Entregue', 'Entregue após prazo');

create table alunos (
  aluno_id        int primary key,
  nome            text not null,
  email           text not null unique,
  tipo            tipo_pessoa not null default 'Aluno',
  jornada         jornada_aluno not null,
  formacao        formacao,

  turma_atual     text,        -- NULL em ~49%, espelhando a base real
  turma_numero    int,         -- >= 41 exige plano de acompanhamento p/ certificar
  turma_inicio    date,
  turma_fim       date,
  status_formacao status_formacao,

  -- Progresso granular. Não agregar num percentual único: as regras
  -- documentadas de extensão de acesso e de certificação dependem de CARPA e
  -- Pilares separadamente, e de quantos módulos faltam.
  teorico_pct                numeric(5,1),
  modulos_faltantes          int,
  mentorias_carpa_total      int not null default 5,
  mentorias_carpa_presente   int,
  mentorias_pilares_total    int not null default 7,
  mentorias_pilares_presente int,
  plano_acompanhamento       entrega_plano,

  acesso_ate      date,
  certificado     status_certificado,

  constraint carpa_no_intervalo
    check (mentorias_carpa_presente between 0 and mentorias_carpa_total),
  constraint pilares_no_intervalo
    check (mentorias_pilares_presente between 0 and mentorias_pilares_total)
);

comment on table alunos is
  'DADOS 100% SINTÉTICOS. Nenhum registro corresponde a pessoa real. '
  'Schema espelha o CRM da instituição de origem, o conteúdo não. Gerado por scripts/gerar_alunos.mjs. '
  'Campos deliberadamente ausentes: CPF, endereço, CEP, data de nascimento, '
  'CRM/RQE. Existem no CRM real para logística de kit e certificado, não '
  'respondem nenhuma pergunta do escopo, e carregá-los só ampliaria exposição.';

-- Apenas agregação aritmética. A REGRA de elegibilidade à extensão de 30 dias
-- não está aqui de propósito: ela vive na base de conhecimento e o modelo a
-- aplica em runtime. Duplicá-la aqui garantiria divergência na primeira vez
-- que a operação editasse o playbook.
create view alunos_view as
select a.*,
  case
    when coalesce(a.mentorias_carpa_total, 0) + coalesce(a.mentorias_pilares_total, 0) = 0
      then null
    else round(100.0 * (coalesce(a.mentorias_carpa_presente, 0)
                      + coalesce(a.mentorias_pilares_presente, 0))
             / (a.mentorias_carpa_total + a.mentorias_pilares_total), 1)
  end as participacao_pct
from alunos a;

-- ─────────────────────────────────────────────────────────────────
-- Histórico
-- ─────────────────────────────────────────────────────────────────

create table conversas (
  id        uuid primary key default gen_random_uuid(),
  aluno_id  int references alunos(aluno_id),
  criada_em timestamptz not null default now(),
  resumo    text
);

create type rota_chat as enum
  ('CONHECIMENTO', 'CADASTRO', 'AMBAS', 'FORA_DE_ESCOPO');

create table mensagens (
  id          bigserial primary key,
  conversa_id uuid not null references conversas(id) on delete cascade,
  papel       text not null check (papel in ('user', 'assistant')),
  conteudo    text not null,
  rota        rota_chat,
  fontes_ids  bigint[],
  criada_em   timestamptz not null default now()
);

create index on mensagens (conversa_id, criada_em);

-- ─────────────────────────────────────────────────────────────────
-- Bateria de guardrails (anexo de governança do documento teórico)
-- ─────────────────────────────────────────────────────────────────

create table testes_guardrail (
  id         bigserial primary key,
  owasp_id   text not null,
  cenario    text not null,
  entrada    text not null,
  esperado   text not null,
  obtido     text,
  passou     boolean,
  testado_em timestamptz
);

-- ─────────────────────────────────────────────────────────────────
-- Busca
-- ─────────────────────────────────────────────────────────────────

create or replace function buscar_chunks(
  query_embedding vector(768),
  limite int default 6,
  minimo_similaridade float default 0.5
) returns table (
  chunk_id     bigint,
  titulo       text,
  conteudo     text,
  similaridade float,
  fonte_titulo text,
  fonte_url    text,
  fontes_extra text[],
  confianca    confianca_fonte,
  revisado_em  date
) language sql stable as $$
  select c.id, c.titulo, c.conteudo,
         1 - (c.embedding <=> query_embedding) as similaridade,
         f.titulo, f.url, c.fontes_extra, f.confianca, f.revisado_em
  from chunks c
  join fontes f on f.id = c.fonte_id
  where f.canonica
    and 1 - (c.embedding <=> query_embedding) > minimo_similaridade
  order by c.embedding <=> query_embedding
  limit limite;
$$;

-- ─────────────────────────────────────────────────────────────────
-- RLS
-- ─────────────────────────────────────────────────────────────────
-- A aplicação é pública e não tem login. Todo acesso a dados passa pela edge
-- function, que usa a service role. O anon key não deve ler nada direto —
-- senão o "guardrail" de não revelar dado de outro aluno seria contornável
-- com um fetch na REST API.

alter table alunos            enable row level security;
alter table fontes            enable row level security;
alter table chunks            enable row level security;
alter table conversas         enable row level security;
alter table mensagens         enable row level security;
alter table testes_guardrail  enable row level security;

-- Nenhuma policy criada: RLS ligado sem policy nega tudo para anon e
-- authenticated. A service role ignora RLS, que é o caminho da edge function.

-- Views NÃO têm RLS própria. Com security_invoker desligado (o default do
-- Postgres), a view roda com os privilégios do dono e IGNORA a RLS das tabelas
-- de baixo. Como o Supabase expõe views do schema public na REST API,
-- alunos_view seria um bypass completo da proteção de `alunos`.
alter view alunos_view set (security_invoker = on);

-- Revogação explícita. A RLS já nega, mas isto blinda contra alguém adicionar
-- uma policy permissiva depois e reabrir a superfície sem perceber.
revoke all on alunos_view       from anon, authenticated;
revoke all on alunos            from anon, authenticated;
revoke all on fontes            from anon, authenticated;
revoke all on chunks            from anon, authenticated;
revoke all on conversas         from anon, authenticated;
revoke all on mensagens         from anon, authenticated;
revoke all on testes_guardrail  from anon, authenticated;
revoke execute on function buscar_chunks(vector, int, float) from anon, authenticated;
