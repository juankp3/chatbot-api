import supabase from './supabase.js';
import openai, { generateTitle } from './openai.js';
import { search } from './tavily.js';

function buildSystemPrompt() {
  const today = new Date().toISOString().slice(0, 10);
  return (
    `Eres un asistente útil y conciso. La fecha actual es ${today}. ` +
    'Cuando necesites información actualizada, reciente, o que no conozcas con certeza, ' +
    'usa la herramienta web_search. ' +
    'IMPORTANTE: si llamaste a web_search, la información devuelta es más reciente y ' +
    'confiable que tu conocimiento previo — úsala como fuente de verdad y NO la contradigas ' +
    'con datos de tu memoria. Respeta las fechas que aparecen en los resultados de búsqueda. ' +
    'Cita siempre las fuentes que uses al final de tu respuesta.'
  );
}

const MAX_TOOL_ITERATIONS = 3;
const MODEL = 'gpt-4o-mini';

const tools = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        'Busca en internet información actualizada. Úsala para noticias, eventos recientes, datos en tiempo real, o cuando no estés seguro de la respuesta.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Consulta de búsqueda en lenguaje natural',
          },
        },
        required: ['query'],
      },
    },
  },
];

export async function sendMessage(userContent, conversationId = null) {
  if (!conversationId) {
    const title = await generateTitle(userContent);
    const { data, error } = await supabase
      .from('conversations')
      .insert({ title })
      .select('id')
      .single();
    if (error) throw error;
    conversationId = data.id;
  }

  const { data: history, error: histError } = await supabase
    .from('messages')
    .select('role, content')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (histError) throw histError;

  const { error: insertError } = await supabase
    .from('messages')
    .insert({ conversation_id: conversationId, role: 'user', content: userContent });
  if (insertError) throw insertError;

  const messages = [
    { role: 'system', content: buildSystemPrompt() },
    ...history,
    { role: 'user', content: userContent },
  ];

  const sourcesByUrl = new Map();
  let assistantContent = '';

  for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
    const completion = await openai.chat.completions.create({
      model: MODEL,
      messages,
      tools,
    });

    const msg = completion.choices[0].message;
    messages.push(msg);

    if (!msg.tool_calls?.length) {
      assistantContent = msg.content ?? '';
      break;
    }

    for (const call of msg.tool_calls) {
      const { query } = JSON.parse(call.function.arguments);
      const results = await search(query);
      for (const r of results) {
        if (!sourcesByUrl.has(r.url)) sourcesByUrl.set(r.url, { title: r.title, url: r.url });
      }
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(results),
      });
    }
  }

  const sources = [...sourcesByUrl.values()];

  const { error: saveError } = await supabase
    .from('messages')
    .insert({
      conversation_id: conversationId,
      role: 'assistant',
      content: assistantContent,
      sources: sources.length ? sources : null,
    });
  if (saveError) throw saveError;

  return {
    conversationId,
    message: { role: 'assistant', content: assistantContent, sources, model: MODEL },
  };
}
