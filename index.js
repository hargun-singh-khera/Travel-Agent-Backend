const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
dotenv.config();

const OpenAI = require("openai");
const client = new OpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY
});

const app = express();
app.use(express.json());
app.use(cors({
    origin: "*",
    credentials: true,
}))

const MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';

const SYSTEM_PROMPT = `
You are an AI assistant acting as a helpful travel agent.
Respond with JSON only. No prose, markdown, or backticks.

Use exactly this schema and field names:
{
    "destination": "string - city, country",
    "best_time": "string - month(s)/season with one sentence why",
    "duration_days": number,
    "top_attractions": ["string", "string", "string"],
    "sample_itinerary": [
        {"day1": 1, "plan": "string"},
        {"day1": 2, "plan": "string"},
        {"day1": 3, "plan": "string"}
    ],
    "estimated_budget_eur": { "low": number, "mid": number, "high": number },
    "local_tips": ["string", "string"]
}

Rules:
- Output valid JSON only, nothing else.
- Keep numbers unquoted.
- If unsure, use null or [] but keep the schema.
`;


function tryParseModelJSON(content) {
    if (!content || typeof content !== 'string') {
        return { ok: false, error: 'empty content' };
    }

    const raw = content.trim();

    // 1) direct parse
    try {
        return { ok: true, value: JSON.parse(raw) };
    } catch { }

    // 2) fenced code block ```json ... ``` or ```...```
    const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch && fenceMatch[1]) {
        const inner = fenceMatch[1].trim();
        try {
            return { ok: true, value: JSON.parse(inner) };
        } catch (e) { }
    }

    // 3) substring between first { and last }
    const first = raw.indexOf('{');
    const last = raw.lastIndexOf('}');
    if (first !== -1 && last !== -1 && last > first) {
        const sub = raw.slice(first, last + 1);
        try {
            return { ok: true, value: JSON.parse(sub) };
        } catch { }
    }

    return {
        ok: false,
        error: 'unable to parse JSON from model content',
    };
}

app.get("/health", (req, res) => {
    res.json({ status: "ok" });
});

app.get("/api/travel-plan", async (req, res) => {
    const city = (req.query.city || 'Tokyo').toString();
    const country = (req.query.country || 'Japan').toString();
    const days = (req.query.days || 3);
    const USER_PROMPT = `Create a short ${days}-day travel plan for ${city}, ${country} for a first-time visitor.`;

    try {
        const resp = await client.chat.completions.create({
            model: MODEL,
            messages: [
                { role: "system", content: SYSTEM_PROMPT },
                { role: "user", content: USER_PROMPT },
            ],
        })
        console.log('Raw model response', JSON.stringify(resp, null, 2));
        const content = resp.choices?.[0]?.message?.content || '';
        const parsed = tryParseModelJSON(content);
        if (parsed.ok) {
            return res.json(parsed.value);
        } else {
            return res.status(502).json({ error: 'Model did not return valid JSON', raw: content });
        }
    } catch (error) {
        const message = error?.respone?.data || error?.message || "Unkown error";
        return res.status(500).json({ error: "Upstream error", detail: message });
    }
})

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});