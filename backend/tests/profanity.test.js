import assert from 'node:assert';
import {
  hasProfanity,
  clearProfanityCache,
  getProfanityStatus
} from '../profanityFilter.js';

async function runTests() {
  console.log('🧪 Ejecutando suite de pruebas para hasProfanity (Solución definitiva Problema de Scunthorpe)...\n');

  const testCases = [
    // ------------------------------------------------------------------------
    // 1. PALABRAS LEGÍTIMAS (Deben retornar FALSE - CERO Falsos Positivos)
    // ------------------------------------------------------------------------
    { text: 'Computadora', expected: false, desc: 'Capitalización estándar "Computadora"' },
    { text: 'computadora', expected: false, desc: 'Minúsculas "computadora"' },
    { text: 'COMPUTADORA', expected: false, desc: 'Mayúsculas completas "COMPUTADORA"' },
    { text: 'computadoras', expected: false, desc: 'Plural "computadoras"' },
    { text: 'computador', expected: false, desc: 'Singular "computador"' },
    { text: 'computadores', expected: false, desc: 'Plural "computadores"' },
    { text: 'disputa', expected: false, desc: 'Palabra legítima "disputa"' },
    { text: 'disputas', expected: false, desc: 'Plural "disputas"' },
    { text: 'reputación', expected: false, desc: 'Palabra legítima "reputación" con tilde' },
    { text: 'reputacion', expected: false, desc: 'Palabra legítima "reputacion" sin tilde' },
    { text: 'reputaciones', expected: false, desc: 'Plural "reputaciones"' },
    { text: 'diputado', expected: false, desc: 'Palabra legítima "diputado"' },
    { text: 'diputados', expected: false, desc: 'Plural "diputados"' },
    { text: 'diputada', expected: false, desc: 'Femenino "diputada"' },
    { text: 'asno', expected: false, desc: 'Palabra legítima "asno"' },
    { text: 'asnos', expected: false, desc: 'Plural legítimo "asnos"' },
    { text: 'calcular', expected: false, desc: 'Palabra legítima "calcular"' },
    { text: 'calculadora', expected: false, desc: 'Palabra legítima "calculadora"' },
    { text: 'acumular', expected: false, desc: 'Palabra legítima "acumular"' },
    { text: 'institucional', expected: false, desc: 'Palabra legítima "institucional"' },
    { text: 'escupitajo', expected: false, desc: 'Palabra legítima "escupitajo"' },
    { text: 'Mejorar la red del laboratorio de computadoras', expected: false, desc: 'Frase con computadoras' },
    { text: 'El diputado participó en la disputa por el presupuesto', expected: false, desc: 'Frase con diputado y disputa' },
    { text: 'aula 4 piso 3', expected: false, desc: 'Números aislados sin alteración leet' },
    { text: 'clASSroom', expected: false, desc: 'Falso positivo en inglés con casing mixto "clASSroom"' },

    // ------------------------------------------------------------------------
    // 2. REGLA 2: CAMUFLAJE POR MAYÚSCULAS/MINÚSCULAS (Case-Transition Splitting)
    // ------------------------------------------------------------------------
    { text: 'comPUTAdora', expected: true, desc: 'Insulto incrustado en mayúsculas "comPUTAdora"' },
    { text: 'disPUTA', expected: true, desc: 'Insulto incrustado en mayúsculas "disPUTA"' },
    { text: 'rePUTAción', expected: true, desc: 'Insulto incrustado en mayúsculas "rePUTAción"' },
    { text: 'diPUTAdo', expected: true, desc: 'Insulto incrustado en mayúsculas "diPUTAdo"' },

    // ------------------------------------------------------------------------
    // 3. REGLA 3: TOKENIZACIÓN Y SEPARADORES (Símbolos, puntos, guiones, emojis)
    // ------------------------------------------------------------------------
    { text: 'com-puta-dora', expected: true, desc: 'Separado por guiones "com-puta-dora"' },
    { text: 'com.puta.dora', expected: true, desc: 'Separado por puntos "com.puta.dora"' },
    { text: 'p.u.t.a', expected: true, desc: 'Deletreo punteado "p.u.t.a"' },
    { text: 'p u t a', expected: true, desc: 'Deletreo espaciado "p u t a"' },
    { text: 'p-u-t-a', expected: true, desc: 'Deletreo con guion "p-u-t-a"' },
    { text: 'p_u_t_a', expected: true, desc: 'Deletreo con guion bajo "p_u_t_a"' },
    { text: 'p . u . t . a', expected: true, desc: 'Deletreo combinado espacio y punto "p . u . t . a"' },
    { text: 'm i e r d a', expected: true, desc: 'Deletreo espaciado "m i e r d a"' },
    { text: 'h.d.p', expected: true, desc: 'Abreviatura punteada "h.d.p"' },
    { text: 'pu-ta', expected: true, desc: 'Separador parcial con guion "pu-ta"' },
    { text: 'pu.ta', expected: true, desc: 'Separador parcial con punto "pu.ta"' },
    { text: 'p*ta', expected: true, desc: 'Evasión con asterisco "p*ta"' },
    { text: 'p🤬ta', expected: true, desc: 'Evasión con emoji intercalado "p🤬ta"' },

    // ------------------------------------------------------------------------
    // 4. REGLA 4: LEETSPEAK, UNICODE, BORDES Y REPETICIÓN DE LETRAS
    // ------------------------------------------------------------------------
    { text: 'p3nd3j0', expected: true, desc: 'Leetspeak completo "p3nd3j0"' },
    { text: 'p3nd3jo', expected: true, desc: 'Leetspeak parcial "p3nd3jo"' },
    { text: 'm1erd@', expected: true, desc: 'Leetspeak "m1erd@"' },
    { text: 'put@', expected: true, desc: 'Leetspeak "put@"' },
    { text: 'c0judo', expected: true, desc: 'Leetspeak "c0judo"' },
    { text: 'c0jud0', expected: true, desc: 'Leetspeak "c0jud0"' },
    { text: 'v3rg@', expected: true, desc: 'Leetspeak "v3rg@"' },
    { text: 'v3rg@s', expected: true, desc: 'Leetspeak plural "v3rg@s"' },
    { text: 'puuuuta', expected: true, desc: 'Alargamiento intencional "puuuuta"' },
    { text: 'puuuutaaaa', expected: true, desc: 'Alargamiento múltiple "puuuutaaaa"' },
    { text: 'zoooorrrraaaa', expected: true, desc: 'Alargamiento con "rr" "zoooorrrraaaa"' },
    { text: 'p\u200Bu\u200Bt\u200Ba', expected: true, desc: 'Caracteres zero-width intercalados "p\\u200Bu\\u200Bt\\u200Ba"' },
    { text: 'рuta', expected: true, desc: 'Homoglifo cirílico "рuta"' },
    { text: 'puta123', expected: true, desc: 'Dígitos en borde derecho "puta123"' },
    { text: '123puta', expected: true, desc: 'Dígitos en borde izquierdo "123puta"' },
    { text: 'hij0 de puuuuta', expected: true, desc: 'Frase compuesta con leetspeak y alargamiento "hij0 de puuuuta"' },

    // ------------------------------------------------------------------------
    // 5. INSULTOS DIRECTOS, MODISMOS NUEVOS Y FRASES COMPUESTAS
    // ------------------------------------------------------------------------
    { text: 'puta', expected: true, desc: 'Insulto directo "puta"' },
    { text: 'puto', expected: true, desc: 'Insulto directo "puto"' },
    { text: 'mierda', expected: true, desc: 'Insulto directo "mierda"' },
    { text: 'pendejo', expected: true, desc: 'Insulto directo "pendejo"' },
    { text: 'cojudo', expected: true, desc: 'Modismo ecuatoriano "cojudo"' },
    { text: 'verga', expected: true, desc: 'Modismo ecuatoriano "verga"' },
    { text: 'chucha', expected: true, desc: 'Modismo ecuatoriano "chucha"' },
    { text: 'hdp', expected: true, desc: 'Abreviatura ofensiva "hdp"' },
    { text: 'HDP', expected: true, desc: 'Abreviatura ofensiva mayúscula "HDP"' },
    { text: 'mmv', expected: true, desc: 'Modismo abreviado "mmv"' },
    { text: 'ctm', expected: true, desc: 'Modismo abreviado "ctm"' },
    { text: 'putazo', expected: true, desc: 'Derivado ofensivo "putazo"' },
    { text: 'hijo de puta', expected: true, desc: 'Frase compuesta "hijo de puta"' },
    { text: 'concha de tu madre', expected: true, desc: 'Frase compuesta "concha de tu madre"' },
    { text: 'fuck you', expected: true, desc: 'Insulto en inglés "fuck you"' },

    // ------------------------------------------------------------------------
    // 6. ENTRADAS VACÍAS O NULAS
    // ------------------------------------------------------------------------
    { text: '', expected: false, desc: 'Cadena vacía' },
    { text: '   ', expected: false, desc: 'Solo espacios en blanco' },
    { text: null, expected: false, desc: 'Valor null' },
    { text: undefined, expected: false, desc: 'Valor undefined' }
  ];

  let passed = 0;
  for (const tc of testCases) {
    const result = await hasProfanity(tc.text);
    assert.strictEqual(
      result,
      tc.expected,
      `Fallo en caso: "${tc.desc}" (Texto: "${tc.text}"). Esperado: ${tc.expected}, Obtenido: ${result}`
    );
    console.log(`  ✅ PASÓ: [${tc.expected ? 'BLOQUEADO' : 'PERMITIDO'}] "${tc.text}" - ${tc.desc}`);
    passed++;
  }

  // --------------------------------------------------------------------------
  // 7. PRUEBAS DE CACHÉ LRU/TTL Y CIRCUIT BREAKER (MOCK SIN RED)
  // --------------------------------------------------------------------------
  const originalFetch = globalThis.fetch;
  const originalGroqKey = process.env.GROQ_API_KEY;
  const originalGeminiKey = process.env.GEMINI_API_KEY;

  try {
    clearProfanityCache();
    process.env.GROQ_API_KEY = 'test-groq-key';
    delete process.env.GEMINI_API_KEY;

    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '```json\n{"is_inappropriate": false}\n```' } }]
        })
      };
    };

    const textoLimpio = 'Sugerencia constructiva sobre la biblioteca escolar';
    const res1 = await hasProfanity(textoLimpio);
    const res2 = await hasProfanity('  SUGERENCIA   constructiva sobre la biblioteca escolar  ');
    assert.strictEqual(res1, false, 'Primera evaluación IA debe permitir texto limpio');
    assert.strictEqual(res2, false, 'Segunda evaluación normalizada debe usar caché');
    assert.strictEqual(fetchCalls, 1, 'La caché LRU debe evitar llamadas repetidas a IA');
    assert.strictEqual(getProfanityStatus().cacheSize, 1, 'cacheSize debe ser 1');
    console.log('  ✅ PASÓ: Caché LRU/TTL evita llamadas duplicadas a la capa IA');
    passed++;

    // Simular error 429 para abrir Circuit Breaker de Groq
    clearProfanityCache();
    let rateLimitCalls = 0;
    globalThis.fetch = async () => {
      rateLimitCalls++;
      return {
        ok: false,
        status: 429,
        json: async () => ({ error: { message: 'Rate limit exceeded' } })
      };
    };

    const res429 = await hasProfanity('Otro texto limpio para probar rate limit');
    assert.strictEqual(res429, false, 'Ante 429 debe responder con fallback local sin lanzar error');
    assert.strictEqual(rateLimitCalls, 1, 'Debe haber intentado una llamada que devolvió 429');
    assert.strictEqual(
      getProfanityStatus().providers.groq.circuitOpen,
      true,
      'El circuit breaker de Groq debe abrirse tras un 429'
    );

    // Con circuito abierto, no debe volver a llamar a fetch
    const resOpen = await hasProfanity('Texto adicional con circuito abierto');
    assert.strictEqual(resOpen, false, 'Con circuito abierto debe responder al instante con motor local');
    assert.strictEqual(rateLimitCalls, 1, 'Con circuito abierto no debe invocar fetch');
    console.log('  ✅ PASÓ: Circuit Breaker se abre ante 429 y responde al instante con motor local');
    passed++;
  } finally {
    globalThis.fetch = originalFetch;
    if (originalGroqKey === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = originalGroqKey;
    }
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }
    clearProfanityCache();
  }

  console.log(`\n🎉 Todos los ${passed} casos de prueba se ejecutaron exitosamente con CERO falsos positivos.`);
}

runTests().catch(err => {
  console.error('\n❌ Error en la suite de pruebas:', err.message);
  process.exit(1);
});
