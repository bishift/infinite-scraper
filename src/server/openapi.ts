import { listMacros, loadMacro } from '../macros/store.js';

// ─── OpenAPI 3.0 spec generator ───────────────────────────────────────────────
//
// Builds the spec dynamically so each macro appears as its own documented
// POST endpoint with the exact parameter schema derived from the macro file.

function paramTypeToOpenApi(type: 'string' | 'number' | 'date'): { type: string; format?: string } {
  switch (type) {
    case 'number': return { type: 'number' };
    case 'date': return { type: 'string', format: 'date' };
    default: return { type: 'string' };
  }
}

// Paramètre ?cache=false : ignorer le cache des résultats (cf. server/cache.ts)
const CACHE_QUERY_PARAM = {
  name: 'cache',
  in: 'query',
  required: false,
  schema: { type: 'string', enum: ['false'] },
  description:
    'false (ou 0 / off / no, ou ?nocache) : exécute réellement la macro au lieu de servir un résultat ' +
    'mis en cache, puis rafraîchit le cache. En-tête de réponse X-Cache : HIT, MISS, BYPASS ou OFF.',
};

export function buildOpenApiSpec(baseUrl: string): object {
  const macroSummaries = listMacros();

  // ── Reusable schemas ────────────────────────────────────────────────────────
  const components = {
    schemas: {
      MacroParameter: {
        type: 'object',
        properties: {
          name: { type: 'string', example: 'contract_id' },
          label: { type: 'string', example: 'Contract ID' },
          type: { type: 'string', enum: ['string', 'number', 'date'] },
          example: { type: 'string' },
        },
        required: ['name', 'label', 'type'],
      },
      MacroSummary: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          status: { type: 'string', enum: ['implemented', 'unimplemented'] },
          parameterCount: { type: 'integer' },
          stepCount: { type: 'integer' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      RunResult: {
        type: 'object',
        properties: {
          macro: { type: 'string' },
          params: { type: 'object', additionalProperties: { type: 'string' } },
          startedAt: { type: 'string', format: 'date-time' },
          completedAt: { type: 'string', format: 'date-time' },
          success: { type: 'boolean' },
          data: { type: 'object', additionalProperties: true, description: 'Extracted key-value pairs and table arrays' },
          error: { type: 'string' },
        },
      },
      Error: {
        type: 'object',
        properties: {
          error: { type: 'string' },
        },
      },
    },
  };

  // ── Fixed paths ─────────────────────────────────────────────────────────────
  const paths: Record<string, object> = {
    '/api/macros': {
      get: {
        tags: ['Macros'],
        summary: 'List all macros',
        responses: {
          200: {
            description: 'Array of macro summaries',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    macros: { type: 'array', items: { $ref: '#/components/schemas/MacroSummary' } },
                  },
                },
              },
            },
          },
        },
      },
    },

    '/api/macros/{name}': {
      get: {
        tags: ['Macros'],
        summary: 'Get macro definition',
        parameters: [
          {
            name: 'name',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            description: 'Macro name',
          },
        ],
        responses: {
          200: {
            description: 'Macro definition including steps and parameters',
            content: { 'application/json': { schema: { type: 'object' } } },
          },
          404: {
            description: 'Macro not found',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
        },
      },
    },

    '/api/macros/{name}/run/batch': {
      post: {
        tags: ['Run'],
        summary: 'Batch-run a macro over multiple parameter sets',
        parameters: [
          {
            name: 'name',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            description: 'Macro name',
          },
          CACHE_QUERY_PARAM,
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['rows'],
                properties: {
                  rows: { type: 'array', items: { type: 'object', additionalProperties: { type: 'string' } } },
                  headed: { type: 'boolean', default: false },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Batch results',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    total: { type: 'integer' },
                    succeeded: { type: 'integer' },
                    results: { type: 'array', items: { $ref: '#/components/schemas/RunResult' } },
                    errors: { type: 'array', items: { type: 'object' } },
                  },
                },
              },
            },
          },
        },
      },
    },
  };

  // ── Per-macro run endpoints ──────────────────────────────────────────────────
  // Each macro gets its own POST /api/macros/{name}/run path with the exact
  // parameter schema, making Swagger UI a fully functional test runner.
  for (const summary of macroSummaries) {
    const macro = loadMacro(summary.name);
    if (!macro) continue;

    // Build properties for each parameter
    const paramsProperties: Record<string, object> = {};
    const required: string[] = [];

    for (const p of macro.parameters) {
      paramsProperties[p.name] = {
        ...paramTypeToOpenApi(p.type),
        description: p.label,
        ...(p.example !== undefined ? { example: p.example } : {}),
      };
      required.push(p.name);
    }

    const bodySchema = {
      type: 'object',
      properties: {
        params: {
          type: 'object',
          description: 'Macro input parameters',
          properties: paramsProperties,
          ...(required.length > 0 ? { required } : {}),
          example: Object.fromEntries(
            macro.parameters.map((p) => [p.name, p.example ?? '']),
          ),
        },
        headed: {
          type: 'boolean',
          default: false,
          description: 'Show the browser window during execution',
        },
      },
      required: ['params'],
    };

    paths[`/api/macros/${summary.name}/run`] = {
      post: {
        tags: [summary.name],
        summary: `Run: ${summary.name}`,
        description: macro.description || '',
        parameters: [CACHE_QUERY_PARAM],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: bodySchema,
            },
          },
        },
        responses: {
          200: {
            description: 'Macro completed successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { result: { $ref: '#/components/schemas/RunResult' } },
                },
              },
            },
          },
          500: {
            description: 'Macro execution failed',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { result: { $ref: '#/components/schemas/RunResult' } },
                },
              },
            },
          },
          400: {
            description: 'Bad request (unknown macro, missing params)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
          },
        },
      },
    };
  }

  return {
    openapi: '3.0.3',
    info: {
      title: 'Infinite Scrapper API',
      version: '1.0.0',
      description:
        'REST API for running browser automation macros. ' +
        'Each macro is a recorded sequence of browser actions that can be replayed with parameters.',
    },
    servers: [{ url: baseUrl, description: 'Local server' }],
    tags: [
      { name: 'Macros', description: 'Manage macro definitions' },
      { name: 'Run', description: 'Execute macros (generic endpoints)' },
      { name: 'Cache', description: 'Cache des résultats de macros (config.json : cache.enabled, ttlSeconds, include)' },
      ...macroSummaries.map((m) => ({
        name: m.name,
        description: m.description || `Run the ${m.name} macro`,
      })),
    ],
    paths: {
      ...paths,
      '/api/cache': {
        get: {
          tags: ['Cache'],
          summary: 'Paramètres et contenu du cache (sans les données)',
          responses: { 200: { description: 'settings, size, entries[{ macro, params, storedAt, expiresAt }]' } },
        },
        delete: {
          tags: ['Cache'],
          summary: 'Vider tout le cache',
          responses: { 200: { description: "{ cleared: nombre d'entrées supprimées }" } },
        },
      },
      '/api/cache/{name}': {
        delete: {
          tags: ['Cache'],
          summary: "Vider le cache d'une macro",
          parameters: [{ name: 'name', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: "{ cleared: nombre d'entrées supprimées }" } },
        },
      },
    },
    components,
  };
}
