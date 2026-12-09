import { describe, expect, it } from 'vitest';
import { flows } from '@nutra/automation-engine';
import {
  defaultConfig, evalCondition, FLOW_NODE_TYPES, FLOW_NODES, FLOW_TEMPLATES, flowGraph, isOpen, nextScheduleRun, portsOf, quietUntil, readConfig, renderTemplate,
  validateFlow, zonedToUtc, type FlowGraph,
} from '@nutra/validation';

const NOW = Date.UTC(2026, 11, 9, 14, 0); // quarta, 11h em Belém
const g = (nodes: [string, string, Record<string, unknown>?][], edges: [string, string, string][]): FlowGraph => ({
  nodes: nodes.map(([id, type, config], i) => ({ id, type: type as never, position: { x: 0, y: i * 100 }, label: '', config: { ...defaultConfig(type as never), ...(config ?? {}) } })),
  edges: edges.map(([source, sourceHandle, target]) => ({ id: `${source}-${sourceHandle}-${target}`, source, sourceHandle, target })),
});

describe('Node Registry', () => {
  it('todo tipo tem configuração padrão válida, portas e executor', () => {
    expect(FLOW_NODE_TYPES.length).toBeGreaterThanOrEqual(60);
    for (const t of FLOW_NODE_TYPES) {
      expect(readConfig(t, {}).ok, t).toBe(true);
      expect(Array.isArray(portsOf(t, defaultConfig(t))), t).toBe(true);
      expect(typeof flows.EXECUTORS[t], t).toBe('function');
      expect(FLOW_NODES[t].label.length, t).toBeGreaterThan(1);
    }
  });
  it('id da porta de cada opção não muda ao renomear ou reordenar', () => {
    const c = { text: 'Escolha', options: [{ id: 'a1', label: 'Comprar' }, { id: 'b2', label: 'Suporte' }] };
    const before = portsOf('msg.menu', c).map((p) => p.id);
    const after = portsOf('msg.menu', { ...c, options: [{ id: 'b2', label: 'Ajuda' }, { id: 'a1', label: 'Quero comprar' }] }).map((p) => p.id);
    expect(before).toContain('opt:a1'); expect(after).toContain('opt:a1'); expect(after).toContain('opt:b2');
  });
  it('botões oficiais: no máximo 3 e título até 20 caracteres', () => {
    expect(readConfig('msg.buttons', { text: 'x', buttons: [1, 2, 3, 4].map((i) => ({ id: `b${i}`, label: 'ok' })) }).ok).toBe(false);
    expect(readConfig('msg.buttons', { text: 'x', buttons: [{ id: 'b1', label: 'x'.repeat(21) }] }).ok).toBe(false);
  });
});

describe('Validação antes de publicar', () => {
  it('fluxo vazio e sem gatilho', () => {
    expect(validateFlow({ nodes: [], edges: [] }, {}).ok).toBe(false);
    expect(validateFlow(g([['t', 'msg.text', { text: 'oi' }]], []), {}).issues.some((i) => /gatilho/.test(i.message))).toBe(true);
  });
  it('bloco solto, campo obrigatório, conexão inválida e saída repetida', () => {
    const v = validateFlow(g([['t', 'trigger.message_received'], ['a', 'msg.text'], ['b', 'end.finish']], [['t', 'next', 'a'], ['t', 'next', 'b'], ['a', 'nao_existe', 'b']]), {});
    const msgs = v.issues.map((i) => i.message).join('\n');
    expect(msgs).toMatch(/preencha "Mensagem"/); expect(msgs).toMatch(/saída que não existe/); expect(msgs).toMatch(/mesma saída/);
  });
  it('variável inexistente e variável de fluxo não criada', () => {
    const v = validateFlow(g([['t', 'trigger.message_received'], ['a', 'msg.text', { text: '{{foo.bar}} {{vars.cpf}}' }], ['f', 'end.finish']], [['t', 'next', 'a'], ['a', 'next', 'f']]), {});
    expect(v.issues.filter((i) => i.level === 'error').map((i) => i.message).join()).toMatch(/inexistente.*\n?|não é criada/);
  });
  it('ciclo sem espera é bloqueado; com espera é permitido', () => {
    const loop = g([['t', 'trigger.manual'], ['a', 'logic.set_var', { assignments: [{ name: 'x', value: '1', type: 'text' }] }], ['b', 'logic.if', { condition: { left: 'vars.x', op: 'eq', right: '1' } }]],
      [['t', 'next', 'a'], ['a', 'next', 'b'], ['b', 'true', 'a']]);
    expect(validateFlow(loop, {}).issues.some((i) => /Ciclo sem espera/.test(i.message))).toBe(true);
    const ok = g([['t', 'trigger.manual'], ['a', 'logic.wait', { delay: { amount: 1, unit: 'h' } }], ['b', 'logic.if', { condition: { left: 'vars.x', op: 'eq', right: '1' } }]],
      [['t', 'next', 'a'], ['a', 'next', 'b'], ['b', 'true', 'a']]);
    expect(validateFlow(ok, {}).issues.some((i) => /Ciclo sem espera/.test(i.message))).toBe(false);
  });
  it('canal incompatível: agendamento não manda mensagem', () => {
    const v = validateFlow(g([['t', 'trigger.schedule'], ['a', 'msg.text', { text: 'oi' }]], [['t', 'next', 'a']]), {});
    expect(v.issues.some((i) => /canal incompatível/.test(i.message))).toBe(true);
  });
  it('integração sem credencial e agente inexistente', () => {
    const v = validateFlow(g([['t', 'trigger.manual'], ['w', 'ext.webhook_send', { url: 'https://x.com' }], ['a', 'ai.classify'], ['ag', 'ai.knowledge', { agentId: '7f0c7f0c-7f0c-4f0c-8f0c-7f0c7f0c7f0c' }]],
      [['t', 'next', 'w'], ['w', 'success', 'a'], ['a', 'other', 'ag']]), {}, { agents: new Set(), credentials: new Set() });
    const m = v.issues.map((i) => i.message).join('\n');
    expect(m).toMatch(/sem credencial/); expect(m).toMatch(/agente inexistente/);
  });
  it('falha obrigatória: porta de erro ou transferência em falha', () => {
    const graph = g([['t', 'trigger.manual'], ['h', 'ext.http', { url: 'https://api.exemplo.com' }], ['f', 'end.finish']], [['t', 'next', 'h'], ['h', 'success', 'f']]);
    expect(validateFlow(graph, { failure: { transfer: false } }).issues.some((i) => /ligue a saída "Erro"/.test(i.message))).toBe(true);
    expect(validateFlow(graph, { failure: { transfer: true } }).issues.some((i) => /ligue a saída "Erro"/.test(i.message))).toBe(false);
  });
  it('modelos prontos passam na validação (salvo campos que a organização escolhe)', () => {
    for (const t of FLOW_TEMPLATES) {
      const b = t.build();
      expect(flowGraph.safeParse(b.graph).success, t.id).toBe(true);
      const errors = validateFlow(b.graph, b.settings).issues.filter((i) => i.level === 'error').map((i) => i.message);
      expect(errors.every((m) => /preencha|escolha|Modelo|agente|etapa/.test(m)), `${t.id}: ${errors.join('; ')}`).toBe(true);
    }
  });
});

describe('Variáveis e condições', () => {
  const ctx = { contact: { name: 'Maria Souza', first_name: 'Maria' }, vars: { total: '150,50' }, nodes: { a: { body: { ok: true } } } };
  it('troca variáveis, usa padrão e não executa código', () => {
    expect(renderTemplate('Olá {{contact.first_name}}!', ctx)).toBe('Olá Maria!');
    expect(renderTemplate('{{contact.email | sem e-mail}}', ctx)).toBe('sem e-mail');
    expect(renderTemplate('{{constructor.constructor}}{{__proto__.x}}', ctx)).toBe('');
    expect(renderTemplate('{{nodes.a.body}}', ctx)).toBe('{"ok":true}');
  });
  it('compara números com vírgula e textos sem acento', () => {
    expect(evalCondition({ left: 'vars.total', op: 'gt', right: '100' }, ctx)).toBe(true);
    expect(evalCondition({ left: 'contact.name', op: 'contains', right: 'SOUZA' }, ctx)).toBe(true);
    expect(evalCondition({ left: 'contact.name', op: 'in_list', right: 'joão, maria souza' }, ctx)).toBe(true);
  });
});

describe('Segurança HTTP (SSRF)', () => {
  it('bloqueia rede interna, metadados e IPv6 local', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
      expect(flows.isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) expect(flows.isPrivateAddress(ip), ip).toBe(false);
  });
  it('só https, sem credencial na URL, sem nomes internos e respeitando hosts da credencial', () => {
    expect(() => flows.checkUrl('http://api.exemplo.com')).toThrow(/https/);
    expect(() => flows.checkUrl('https://user:pw@api.exemplo.com')).toThrow(/usuário e senha/);
    expect(() => flows.checkUrl('https://localhost/x')).toThrow(/interno/);
    expect(() => flows.checkUrl('https://169.254.169.254/latest')).toThrow(/interna/);
    expect(() => flows.checkUrl('https://api.exemplo.com:22')).toThrow(/Porta/);
    expect(() => flows.checkUrl('https://evil.com', ['exemplo.com'])).toThrow(/só pode ser usada/);
    expect(flows.checkUrl('https://api.exemplo.com/x', ['exemplo.com']).hostname).toBe('api.exemplo.com');
  });
  it('assinatura HMAC estável', () => {
    expect(flows.signBody('segredo123', '{"a":1}', 1700000000)).toMatch(/^[0-9a-f]{64}$/);
    expect(flows.signBody('segredo123', '{"a":1}', 1700000000)).toBe(flows.signBody('segredo123', '{"a":1}', 1700000000));
  });
});

describe('Respostas e horários', () => {
  it('opção por botão, número, texto igual ou contido', () => {
    const o = [{ id: 'c', label: 'Comprar' }, { id: 's', label: 'Suporte' }];
    expect(flows.pickOption('m', o, 'x', 'm.s')?.id).toBe('s');
    expect(flows.pickOption('m', o, '1', null)?.id).toBe('c');
    expect(flows.pickOption('m', o, 'suporte', null)?.id).toBe('s');
    expect(flows.pickOption('m', o, 'quero comprar agora', null)?.id).toBe('c');
    expect(flows.pickOption('m', o, 'nada a ver', null)).toBeNull();
  });
  it('validação das perguntas', () => {
    expect(flows.validateAnswer('email', 'Maria@Ex.com')).toBe('maria@ex.com');
    expect(flows.validateAnswer('email', 'maria')).toBeNull();
    expect(flows.validateAnswer('cpf', '529.982.247-25')).toBe('52998224725');
    expect(flows.validateAnswer('cpf', '111.111.111-11')).toBeNull();
    expect(flows.validateAnswer('date', '31/02/2026')).toBeNull();
    expect(flows.validateAnswer('date', '1/2/26')).toBe('01/02/2026');
    expect(flows.validateAnswer('yesno', 'Sim, pode')).toBe('sim');
    expect(flows.validateAnswer('number', '1.234,5')).toBe(1234.5);
  });
  it('expediente, agendamento e horário de silêncio no fuso', () => {
    const sched = [{ day: 3, start: '08:00', end: '18:00' }];
    expect(isOpen(NOW, 'America/Belem', sched)).toBe(true);
    expect(isOpen(NOW, 'America/Belem', sched, ['2026-12-09'])).toBe(false);
    const next = nextScheduleRun({ every: 'day', time: '09:00', weekday: 1, timezone: 'America/Belem' }, NOW);
    expect(new Date(next).toISOString()).toBe('2026-12-10T12:00:00.000Z');
    const wk = nextScheduleRun({ every: 'weekdays', time: '09:00', weekday: 1, timezone: 'America/Belem' }, Date.UTC(2026, 11, 11, 13, 0)); // sexta 10h
    expect(new Date(wk).toISOString()).toBe('2026-12-14T12:00:00.000Z');
    expect(zonedToUtc(2026, 12, 9, 11, 0, 'America/Belem')).toBe(NOW);
    expect(quietUntil(Date.UTC(2026, 11, 10, 2, 0), 'America/Belem', '22:00', '08:00')).toBe(Date.UTC(2026, 11, 10, 11, 0));
    expect(quietUntil(NOW, 'America/Belem', '22:00', '08:00')).toBeNull();
  });
});

describe('Simulador (mesmo intérprete do motor)', () => {
  const triagem = FLOW_TEMPLATES.find((t) => t.id === 'triagem')!.build();
  it('menu: resposta inválida pede de novo; opção certa segue pela porta da opção', async () => {
    let st = await flows.simStart(triagem.graph, triagem.settings, { text: 'oi', now: NOW });
    expect(st.session.status).toBe('waiting_reply');
    expect(st.transcript.at(-1)?.text).toMatch(/Como posso ajudar/);
    st = await flows.simAct(triagem.graph, triagem.settings, st, { type: 'reply', text: 'banana' });
    expect(st.session.counters.invalid).toBe(1);
    expect(st.transcript.at(-1)?.text).toMatch(/Não entendi/);
    st = await flows.simAct(triagem.graph, triagem.settings, st, { type: 'reply', text: '3' });
    expect(st.session.status).toBe('transferred');
    expect(st.path).toEqual(expect.arrayContaining(['gatilho', 'horario', 'menu', 'transferir']));
  });
  it('limite de respostas inválidas aplica a política de falha (transferir)', async () => {
    let st = await flows.simStart(triagem.graph, triagem.settings, { text: 'oi', now: NOW });
    for (const t of ['a', 'b', 'c']) st = await flows.simAct(triagem.graph, triagem.settings, st, { type: 'reply', text: t });
    expect(st.session.status).toBe('transferred');
    expect(st.session.detail).toMatch(/inválidas/);
  });
  it('fora do expediente vai pelo caminho "Fechado"', async () => {
    const night = Date.UTC(2026, 11, 10, 2, 0); // 23h em Belém
    const st = await flows.simStart(triagem.graph, triagem.settings, { text: 'oi', now: night });
    expect(st.transcript.some((b) => /fora do horário/.test(b.text))).toBe(true);
  });
  it('pergunta com validação, variável e inatividade', async () => {
    const lead = FLOW_TEMPLATES.find((t) => t.id === 'lead')!.build();
    // a organização escolhe a etapa do CRM antes de publicar
    lead.graph.nodes.find((n) => n.id === 'crm')!.config.stageId = '7f0c7f0c-7f0c-4f0c-8f0c-7f0c7f0c7f0c';
    let st = await flows.simStart(lead.graph, lead.settings, { text: 'qual o preço?', now: NOW });
    st = await flows.simAct(lead.graph, lead.settings, st, { type: 'reply', text: 'Maria' });
    st = await flows.simAct(lead.graph, lead.settings, st, { type: 'reply', text: 'isso não é email' });
    expect(st.session.status).toBe('waiting_reply');
    st = await flows.simAct(lead.graph, lead.settings, st, { type: 'reply', text: 'maria@exemplo.com' });
    expect(st.session.vars).toMatchObject({ nome_lead: 'Maria', email_lead: 'maria@exemplo.com' });
    expect(st.session.status).toBe('completed');
    let idle = await flows.simStart(lead.graph, lead.settings, { text: 'preço', now: NOW });
    idle = await flows.simAct(lead.graph, lead.settings, idle, { type: 'advance', ms: 31 * 60_000 });
    expect(idle.session.status).toBe('completed');
    expect(idle.session.detail).toMatch(/inatividade/);
  });
  it('palavra de encerramento termina a execução', async () => {
    let st = await flows.simStart(triagem.graph, triagem.settings, { text: 'oi', now: NOW });
    st = await flows.simAct(triagem.graph, triagem.settings, st, { type: 'reply', text: 'Sair' });
    expect(st.session.status).toBe('completed');
    expect(st.transcript.some((b) => /Se precisar/.test(b.text))).toBe(true);
  });
  it('espera de 1 dia continua só quando o relógio passa; evento esperado acorda', async () => {
    const graph = g([['t', 'trigger.manual'], ['w', 'logic.wait', { delay: { amount: 1, unit: 'd' } }], ['e', 'logic.wait_event', { event: 'order_delivered' }], ['m', 'msg.text', { text: 'chegou!' }], ['f', 'end.finish']],
      [['t', 'next', 'w'], ['w', 'next', 'e'], ['e', 'event', 'm'], ['m', 'next', 'f']]);
    let st = await flows.simStart(graph, { inactivity: null }, { now: NOW });
    expect(st.session.status).toBe('waiting_time');
    st = await flows.simAct(graph, { inactivity: null }, st, { type: 'advance', ms: 23 * 3_600_000 });
    expect(st.session.status).toBe('waiting_time');
    st = await flows.simAct(graph, { inactivity: null }, st, { type: 'advance', ms: 2 * 3_600_000 });
    expect(st.session.status).toBe('waiting_event');
    st = await flows.simAct(graph, { inactivity: null }, st, { type: 'event', event: 'order_delivered' });
    expect(st.session.status).toBe('completed');
    expect(st.transcript.some((b) => b.text === 'chegou!')).toBe(true);
  });
  it('falha forçada vai pela porta de erro; sem porta, aplica a política', async () => {
    const graph = g([['t', 'trigger.manual'], ['h', 'ext.http', { url: 'https://api.exemplo.com' }], ['ok', 'msg.text', { text: 'ok' }], ['err', 'msg.text', { text: 'deu erro' }]],
      [['t', 'next', 'h'], ['h', 'success', 'ok'], ['h', 'error', 'err']]);
    const st = await flows.simStart(graph, {}, { now: NOW, forceFail: ['h'] });
    expect(st.transcript.some((b) => b.text === 'deu erro')).toBe(true);
    const noPort = g([['t', 'trigger.manual'], ['h', 'ext.http', { url: 'https://api.exemplo.com' }]], [['t', 'next', 'h']]);
    const st2 = await flows.simStart(noPort, { failure: { transfer: false } }, { now: NOW, forceFail: ['h'] });
    expect(st2.session.status).toBe('failed');
    expect(st2.steps.at(-1)?.error).toMatch(/Falha forçada/);
  });
  it('A/B fixo por execução e ciclo sem espera para com erro claro', async () => {
    const ab = g([['t', 'trigger.manual'], ['ab', 'logic.ab_test', { variants: [{ id: 'a', label: 'A', weight: 100 }, { id: 'b', label: 'B', weight: 0 }] }], ['a', 'end.finish'], ['b', 'end.cancel']],
      [['t', 'next', 'ab'], ['ab', 'opt:a', 'a'], ['ab', 'opt:b', 'b']]);
    const st = await flows.simStart(ab, {}, { now: NOW });
    expect(st.session.status).toBe('completed');
    const loop = g([['t', 'trigger.manual'], ['a', 'logic.set_var', { assignments: [{ name: 'x', value: '1', type: 'text' }] }]], [['t', 'next', 'a'], ['a', 'next', 'a']]);
    const st2 = await flows.simStart(loop, { failure: { transfer: false } }, { now: NOW });
    expect(st2.session.status).toBe('failed');
    expect(st2.session.detail).toMatch(/ciclo sem espera/);
  });
  it('fora da janela de 24 h só modelo aprovado sai; texto vai para erro', async () => {
    const graph = g([['t', 'trigger.manual'], ['m', 'msg.text', { text: 'oi' }]], [['t', 'next', 'm']]);
    const st = await flows.simStart(graph, { failure: { transfer: false } }, { now: NOW, contact: { windowOpen: false } });
    expect(st.session.status).toBe('failed');
    expect(st.session.error).toMatch(/24 h/);
  });
});

describe('Editor visual (modelo do canvas)', async () => {
  const m = await import('../../apps/web/components/flows/model');
  const tpl = FLOW_TEMPLATES.find((t) => t.id === 'triagem')!.build();

  it('canvas ↔ grafo sem perder blocos, portas nem conexões', () => {
    const c = m.toCanvas(tpl.graph);
    const back = m.toGraph(c.nodes, c.edges);
    expect(back.nodes.map((n) => n.id)).toEqual(tpl.graph.nodes.map((n) => n.id));
    expect(back.edges.map((e) => `${e.source}:${e.sourceHandle}>${e.target}`).sort()).toEqual(tpl.graph.edges.map((e) => `${e.source}:${e.sourceHandle}>${e.target}`).sort());
    expect(flowGraph.safeParse(back).success).toBe(true);
  });

  it('cada opção do menu tem sua saída; apagar a opção remove só a conexão dela', () => {
    const graph = g([['t', 'trigger.manual'], ['menu', 'msg.menu', { text: 'Escolha', options: [{ id: 'a', label: 'Um' }, { id: 'b', label: 'Dois' }] }], ['x', 'end.finish'], ['y', 'end.finish']],
      [['t', 'next', 'menu'], ['menu', 'opt:a', 'x'], ['menu', 'opt:b', 'y']]);
    const c = m.toCanvas(graph);
    expect(m.portsFor(c.nodes[1]!.data).map((p) => p.id)).toEqual(expect.arrayContaining(['opt:a', 'opt:b']));
    const nodes = c.nodes.map((n) => (n.id === 'menu' ? { ...n, data: { ...n.data, config: { ...n.data.config, options: [{ id: 'a', label: 'Um' }] } } } : n));
    const edges = m.pruneEdges(nodes, c.edges);
    expect(edges.map((e) => e.sourceHandle)).toEqual(['next', 'opt:a']);
  });

  it('auto layout da esquerda para a direita e cópia com ids novos', () => {
    const c = m.toCanvas(tpl.graph);
    const laid = m.autoLayout(c.nodes, c.edges);
    expect(new Set(laid.map((n) => `${n.position.x},${n.position.y}`)).size).toBe(laid.length); // nenhum bloco em cima do outro
    const trig = laid.find((n) => n.data.type.startsWith('trigger.'))!;
    expect(Math.min(...laid.map((n) => n.position.x))).toBe(trig.position.x);
    const taken = new Set(c.nodes.map((n) => n.id));
    const copy = m.cloneBlocks(c.nodes.slice(0, 3), c.edges, taken);
    expect(copy.nodes.every((n) => !c.nodes.some((o) => o.id === n.id))).toBe(true);
    expect(copy.edges.every((e) => copy.nodes.some((n) => n.id === e.source) && copy.nodes.some((n) => n.id === e.target))).toBe(true);
    expect(flowGraph.safeParse(m.toGraph([...c.nodes, ...copy.nodes], [...c.edges, ...copy.edges])).success).toBe(true);
  });

  it('validação no navegador usa as mesmas regras do servidor e aponta o bloco', () => {
    const opts = { departments: [], users: [], stages: [], media: [], agents: [], credentials: [], webhooks: [], flows: [], tags: [], products: [], templates: [] };
    const ctx = m.checkCtx(opts, '00000000-0000-4000-8000-000000000001');
    const bad = g([['t', 'trigger.manual'], ['ag', 'ai.agent', { agentId: '00000000-0000-4000-8000-0000000000aa' }]], [['t', 'next', 'ag']]);
    const v = m.localValidate(bad, tpl.settings, ctx);
    expect(v.ok).toBe(false);
    expect(m.issuesByNode(v.issues).has('ag')).toBe(true);
    expect(v).toEqual(validateFlow(bad, tpl.settings, ctx));
  });
});
