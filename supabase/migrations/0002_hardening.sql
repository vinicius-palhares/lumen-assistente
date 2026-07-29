-- Correções apontadas pelo database linter do Supabase depois da 0001.
-- Aplicadas com as tabelas ainda vazias — momento de menor risco.

-- ── Lint 0011: search_path mutável em função ──────────────────────────
-- Sem search_path fixo, quem chama a função pode manipular a resolução de nomes
-- e fazer com que ela opere sobre objetos diferentes dos pretendidos.
alter function public.buscar_chunks(vector, int, float)
  set search_path = public, extensions, pg_temp;

-- ── Lint 0014: extensão no schema public ──────────────────────────────
-- Extensão em public polui o namespace da aplicação e é exposta na API.
-- Mover não invalida a coluna vector(768) já criada: a referência é por OID de
-- tipo, e `extensions` já está no search_path dos papéis do Supabase.
create schema if not exists extensions;
alter extension vector set schema extensions;

-- ── Lints 0028/0029: SECURITY DEFINER executável por anon ─────────────
-- rls_auto_enable() NÃO é deste projeto: veio com o Supabase. É um event trigger
-- que liga RLS automaticamente em tabelas novas do schema public. Mantida de
-- propósito, é rede de segurança.
--
-- O alerta é falso positivo na prática: a função retorna `event_trigger`, e
-- função desse tipo não pode ser invocada como RPC comum. Revogado de todo modo
-- para remover a superfície do /rest/v1/rpc.
--
-- Não afeta o trigger: o disparo executa como dono da função e não consulta
-- privilégio de EXECUTE do papel que emitiu o DDL.
--
-- ATENÇÃO — a pegadinha que custou uma rodada aqui:
-- `CREATE FUNCTION` concede EXECUTE a PUBLIC por DEFAULT. Revogar de anon e
-- authenticated é NO-OP enquanto o grant a PUBLIC existir, porque os dois
-- papéis o herdam. Tem que revogar de PUBLIC. O mesmo vale para buscar_chunks,
-- que na 0001 também ficou acessível por herança.
revoke execute on function public.rls_auto_enable()                 from public, anon, authenticated;
revoke execute on function public.buscar_chunks(vector, int, float) from public, anon, authenticated;

-- Reafirma o acesso pretendido: só a service role chama buscar_chunks, e ela vem
-- da edge function.
grant execute on function public.buscar_chunks(vector, int, float) to service_role;

-- Verificação (proacl deve listar apenas postgres e service_role):
--   select proname, proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--   where n.nspname = 'public' and proname in ('buscar_chunks','rls_auto_enable');

-- ── O que permanece, de propósito ─────────────────────────────────────
-- Lint 0008 (`rls_enabled_no_policy`, nível INFO) segue apontado nas 6 tabelas.
-- É o desenho pretendido: RLS ligada sem nenhuma policy nega tudo para anon e
-- authenticated, e só a service role da edge function passa. Criar policy aqui
-- seria abrir acesso, não fechar.
