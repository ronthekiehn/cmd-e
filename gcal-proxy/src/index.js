const GEMINI_MODEL = "gemini-3.5-flash-lite";

const string = { type: "string" };
const EVENT_SCHEMA = {
  type: "object",
  properties: { Type: { type: "string", enum: ["Event", "Task"] }, Title: string, Start: string, End: string, Other: string },
  required: ["Type", "Title", "Start", "End", "Other"],
};
const RECURRENCE_SCHEMA = {
  type: "object",
  properties: {
    freq: { type: "string", enum: ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] },
    interval: { type: "integer", minimum: 1 },
    count: { type: "integer", minimum: 1 },
    until: string,
  },
  required: ["freq", "interval"],
};

export default {
  async fetch(request, env) {
    // Handle CORS preflight requests
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
        status: 405,
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    try {
      const url = new URL(request.url);
      
      if (url.pathname === '/event') {
        return await handleEventRequest(request, env);
      } else if (url.pathname === '/recurrence') {
        return await handleRecurrenceRequest(request, env);
      }
      
      return new Response('Not Found', { status: 404 });
      
    } catch {
      return errorResponse(500, { error: "Failed to generate content" });
    }
  }
};

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function resolveNextWeekdays(input, timestamp) {
  if (typeof input !== "string" || typeof timestamp !== "string") return input;
  const iso = timestamp.match(/^(\d{4})-(\d{2})-(\d{2})(?:T|\s|$)/);
  const us = timestamp.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s+\d{1,2}:\d{2}/);
  if (!iso && !us) return input;
  const [year, month, day] = (iso ? iso.slice(1) : [us[3], us[1], us[2]]).map(Number);
  // Use the supplied wall date, independent of the Worker's timezone.
  const base = new Date(Date.UTC(year, month - 1, day));
  if (base.getUTCFullYear() !== year || base.getUTCMonth() !== month - 1 || base.getUTCDate() !== day) return input;
  return input.replace(/\bnext\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi, (_phrase, weekday) => {
    const delta = (WEEKDAYS.indexOf(weekday.toLowerCase()) - base.getUTCDay() + 7) % 7 || 7;
    const date = new Date(base);
    date.setUTCDate(base.getUTCDate() + delta);
    return date.toISOString().slice(0, 10);
  });
}

async function handleEventRequest(request, env) {
  const { input, timestamp } = await request.json();
  
  const eventInstructions = 
		 'You are a scheduling app. Take what the user says in natural English, and output ONLY a raw JSON object (no markdown, no code blocks) that represents the event for Google Calendar.\n' +
		  'IMPORTANT DATE HANDLING RULES:\n' +
		  '- Always use the current date/time provided as reference for relative dates\n' +
		  '- "tomorrow" the day after the current date\n' +
		  '- "next [day]" means the next occurrence of that day, even if its in the same week\n' +
		  '- If no year is specified, assume the nearest future occurrence\n' +
		  '- If only a date is specified WITHOUT a time (e.g., "lunch on friday"), leave Start and End EMPTY (as "")\n' +
		  '- NEVER assume a default time (like midnight or noon) when only a date is given\n' +
		  '- Only include a time in Start/End if the user EXPLICITLY specifies it\n' +
		  '- All dates WITH times should be output in ISO 8601 format (YYYY-MM-DDTHH:mm:ss)\n\n' +
		  '- If a user says an event is "at" a time, that means the event starts at that time\n' +
		  '- If a user says an event is "from" a time, that means the event starts at that time\n' +
		  '- If a user says an event is "until" a time, that means the event ends at that time\n' +
		  '- If a user says an event is "to" a time, that means the event ends at that time\n' +
		  '- If a user says an event is "between" two times, that means the event starts at the first time and ends at the second time. that includes if they put a "-" between the two times (ie 1-2) means starts at 1, and ends at 2\n' +
      '- Do not write arbitrary times unless they are specified, ex: 1 is 1:00 or 13:00 depending on context, 1:05 is 1:05\n\n' +

		  
		  'The output must be valid JSON with the following fields: Type, Title, Start, End, Other.\n' +
		  '- If a parameter is not given by the prompt, leave it as an empty string ("").\n' +
		  '- For example, if the End time is not given, DO NOT ASSUME A DURATION OF THE EVENT.\n\n' +
		  'Output fields:\n' +
		  'Type: Enum: "Event" or "Task"\n' +
		  'Title: String: The event title, keep it short, extra information goes into the Other field\n' +
		  'Start: String: The start date and time (ISO 8601), or empty string if time not specified\n' +
		  'End: String: The end date and time (ISO 8601), or empty string if time not specified\n' +
		  'Other: String: Any other information given\n\n' +

		  
		  'Remember, no markdown, and no code blocks, only JSON';
  
	const prompt = `Reference timestamp: ${timestamp}\n\nUser input: ${resolveNextWeekdays(input, timestamp)}`;
  
  return generateJson(env, prompt, eventInstructions, EVENT_SCHEMA);
}

async function handleRecurrenceRequest(request, env) {
  const { input, timestamp } = await request.json();
  
  const recurrenceInstructions = 
    'You are a scheduling app.  Take what the user says in natural English, and output ONLY a raw JSON object (no markdown, no code blocks) that represents the recurrence of an event for Google Calendar.\n' +
    'Examples: "every friday", "weekly", "every other monday"\n' +
    'Output only: {\n' +
    '  "freq": "DAILY|WEEKLY|MONTHLY|YEARLY",\n' +
    '  "interval": number,\n' +
    '  "count": number (optional),\n' +
    '  "until": "ISO8601 date" (optional)\n' +
    '}' +
	'Remember, no markdown, and no code blocks, only JSON';

  const prompt = `Reference timestamp: ${timestamp}\n\nUser input: ${input}`;
  
  return generateJson(env, prompt, recurrenceInstructions, RECURRENCE_SCHEMA);
}

async function generateJson(env, prompt, systemInstruction, responseJsonSchema) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.API_KEY,
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        systemInstruction: { parts: [{ text: systemInstruction }] },
        generationConfig: { responseMimeType: "application/json", responseJsonSchema, thinkingConfig: { thinkingLevel: "low" } },
      }),
    },
  );

  if (!response.ok) {
    return upstreamError(response);
  }

  const data = await response.json();
  const generatedText = data?.candidates?.[0]?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("") ?? "";
  const generated = JSON.parse(generatedText);
  if (!generated || typeof generated !== "object" || Array.isArray(generated)) {
    throw new Error("Gemini did not return a JSON object");
  }

  return new Response(generatedText, {
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

function errorResponse(status, payload) {
  return Response.json(payload, {
    status,
    headers: { "Access-Control-Allow-Origin": "*" },
  });
}

const RPC_STATUSES = new Set([
  "RESOURCE_EXHAUSTED", "INVALID_ARGUMENT", "PERMISSION_DENIED",
  "UNAUTHENTICATED", "NOT_FOUND", "FAILED_PRECONDITION", "UNAVAILABLE",
  "DEADLINE_EXCEEDED", "INTERNAL",
]);

function quotaKind(metric, id) {
  const match = typeof metric === "string" && metric.match(
    /^generativelanguage\.googleapis\.com\/generate_content_(?:(?:free_tier|paid_tier)_)?(requests|input_token_count|output_token_count)$/,
  );
  if (!match) return undefined;
  const window = typeof id === "string" &&
    id.match(/^(?:GenerateRequests|GenerateContentInputTokens|GenerateContentOutputTokens)Per(Day|Minute)PerProjectPerModel(?:-FreeTier|-PaidTier)?$/);
  return window ? `${match[1]}_per_${window[1].toLowerCase()}` : match[1];
}

async function upstreamError(response) {
  const body = await response.json().catch(() => null);
  const source = body?.error;
  const status = response.status;
  const upstream = { httpStatus: status, model: GEMINI_MODEL };
  if (RPC_STATUSES.has(source?.status)) upstream.status = source.status;
  const quotas = [];
  for (const detail of Array.isArray(source?.details) ? source.details : []) {
    if (detail?.["@type"] === "type.googleapis.com/google.rpc.QuotaFailure") {
      const violations = Array.isArray(detail.violations) ? detail.violations : [];
      for (const violation of violations.slice(0, 5 - quotas.length)) {
        const kind = quotaKind(violation?.quotaMetric, violation?.quotaId);
        if (!kind) continue;
        const raw = violation.quotaValue;
        const quota = { kind };
        if ((typeof raw === "number" || (typeof raw === "string" && /^\d{1,16}$/.test(raw))) &&
            Number.isSafeInteger(Number(raw)) && Number(raw) >= 0) quota.limit = Number(raw);
        quotas.push(quota);
      }
    }
    if (detail?.["@type"] === "type.googleapis.com/google.rpc.RetryInfo" &&
        typeof detail.retryDelay === "string" && /^\d{1,9}(?:\.\d{1,9})?s$/.test(detail.retryDelay)) {
      upstream.retryAfterSeconds = Math.ceil(Number(detail.retryDelay.slice(0, -1)));
    }
  }
  if (quotas.length) upstream.quotas = quotas;
  return errorResponse(status === 429 ? 429 : 502, {
    error: status === 429 ? "Gemini rate limited this request" : "Gemini request failed",
    upstream,
  });
}
