const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const dotenv = require("dotenv");
dotenv.config();
const User = require("./models/user.model");
const { connectDB } = require("./db/db.connect");
const { verifyJWT } = require("./middleware/index");

const OpenAI = require("openai");
const client = new OpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: process.env.OPENROUTER_API_KEY
});

connectDB();

const corsOptions = {
    origin: ["https://travel-agent-frontend-pi.vercel.app", "http://localhost:5173"],
    credentials: true,
    optionSuccessStatus: 200,
}

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(cors(corsOptions));

const MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free';

const SYSTEM_PROMPT = `
You are an AI assistant acting as a helpful travel agent.
Respond with JSON only. No prose, markdown, or backticks.

Use exactly this schema and field names:
{
    "from": "string - departure city, country",
    "destination": "string - city, country",
    "best_time": "string - month(s)/season with one sentence why",
    "duration_days": number,
    "top_attractions": ["string", "string", "string"],
    "sample_itinerary": [
        {"day1": 1, "plan": "string"},
    ],
    "estimated_budget_usd": { "low": number, "mid": number, "high": number },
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

app.get("/api/travel-plan", verifyJWT, async (req, res) => {
    const city = (req.query.city).toString();
    const country = (req.query.country).toString();
    const days = (req.query.days || 1);
    const budget = (req.query.budget || 20);
    const from = (req.query.from || "").toString();

    if (!city || !country || !from) {
        return res.status(400).json({ message: "From, city and country are required"})
    }

    const USER_PROMPT = `Create a short ${days}-day travel plan with budget $${budget} USD for ${city}, ${country} traveling from ${from}.`;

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
        const message = error?.response?.data || error?.message || "Unkown error";
        return res.status(500).json({ error: "Upstream error", detail: message });
    }
})

app.post("/auth/signup", async (req, res) => {
    try {
        const { name, email, password } = req.body;
        if (!name || !email || !password) {
            return res.status(400).json({ message: "All fields are required " })
        }
        const userExists = await User.findOne({ email })
        if (userExists) {
            return res.status(409).json({ message: "User already exists " })
        }
        const user = new User({ name, email, password })
        await user.save()
        return res.status(201).json({ message: "User registered successfully" })
    } catch (error) {
        console.log("Error while registering user", error.message)
        res.status(500).json({ error: "Failed to register user" })
    }
})

app.post("/auth/login", async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ message: "All fields are required " })
        }
        const user = await User.findOne({ email })
        if (!user) {
            return res.status(400).json({ message: "User not found " })
        }
        if (password === user.password) {
            const token = jwt.sign({ userId: user._id, email }, process.env.JWT_SECRET, { expiresIn: "1d" })
            return res.status(200).json({ message: "User logged in successfully", token })
        } else {
            return res.status(400).json({ message: "Invalid credentials " })
        }
    } catch (error) {
        console.log("Error while logging in user", error.message)
        res.status(500).json({ error: "Failed to login " })
    }
})

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});