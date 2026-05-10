const { Telegraf } = require('telegraf');
const http = require('http');
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const BOT_TOKEN = process.env.BOT_TOKEN;
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'servers.json');

if (!BOT_TOKEN) {
    console.error('ОШИБКА: BOT_TOKEN не задан!');
    process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// Инициализация базы данных (простая файловая система для сохранения при перезагрузках Render)
let userServers = {};
try {
    if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE);
        userServers = JSON.parse(raw);
        // Преобразуем массивы обратно в Set для производительности в памяти
        Object.keys(userServers).forEach(id => {
            userServers[id] = new Set(userServers[id]);
        });
    }
} catch (e) {
    console.error('Ошибка загрузки базы данных:', e);
    userServers = {};
}

const saveToDisk = () => {
    try {
        const toSave = {};
        Object.keys(userServers).forEach(id => {
            toSave[id] = Array.from(userServers[id]);
        });
        fs.writeFileSync(DATA_FILE, JSON.stringify(toSave));
    } catch (e) {
        console.error('Ошибка сохранения:', e);
    }
};

// --- Keep-Alive Logic (Каждые 15 секунд) ---
setInterval(async () => {
    const allUrls = new Set();
    Object.values(userServers).forEach(set => {
        set.forEach(url => allUrls.add(url));
    });

    for (const url of allUrls) {
        try {
            await axios.get(url, {
                timeout: 8000,
                headers: { 'User-Agent': 'KeepAliveBot/1.0 (Monitoring)' }
            });
            console.log(`[${new Date().toLocaleTimeString()}] PING OK: ${url}`);
        } catch (err) {
            console.error(`[${new Date().toLocaleTimeString()}] PING FAIL: ${url} -> ${err.message}`);
        }
    }
}, 15000);

// --- Bot Logic ---
bot.start((ctx) => {
    ctx.replyWithMarkdown(
        `🚀 *Keep-Alive Мониторинг*\n\nЯ буду пинговать ваши сервера каждые *15 секунд*, чтобы они не уходили в спящий режим.\n\nНажмите кнопку ниже, чтобы управлять списком серверов.`,
        {
            reply_markup: {
                inline_keyboard: [
                    [{ text: '💎 Открыть Панель Управления', web_app: { url: process.env.WEBAPP_URL || `https://${process.env.RENDER_EXTERNAL_HOSTNAME}` } }]
                ]
            }
        }
    );
});

bot.catch((err) => console.error('Telegraf Error:', err));

// --- HTTP Server (API + Static) ---
const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') { res.writeHead(200); return res.end(); }

    const url = new URL(req.url, `http://${req.headers.host}`);
    
    if (req.method === 'GET' && url.pathname === '/') {
        const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html' });
        return res.end(html);
    }

    if (req.method === 'GET' && url.pathname === '/api/servers') {
        const userId = url.searchParams.get('userId');
        const list = userServers[userId] ? Array.from(userServers[userId]) : [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(list));
    }

    if (req.method === 'POST' && url.pathname === '/api/servers') {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            try {
                const { userId, targetUrl } = JSON.parse(body);
                if (!userServers[userId]) userServers[userId] = new Set();
                userServers[userId].add(targetUrl);
                saveToDisk();
                res.writeHead(200); res.end(JSON.stringify({ ok: true }));
            } catch (e) {
                res.writeHead(400); res.end();
            }
        });
        return;
    }

    if (req.method === 'DELETE' && url.pathname === '/api/servers') {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            try {
                const { userId, targetUrl } = JSON.parse(body);
                if (userServers[userId]) userServers[userId].delete(targetUrl);
                saveToDisk();
                res.writeHead(200); res.end(JSON.stringify({ ok: true }));
            } catch (e) {
                res.writeHead(400); res.end();
            }
        });
        return;
    }

    res.writeHead(404); res.end();
});

// КРИТИЧЕСКИ ВАЖНО: 0.0.0.0 для Render.com
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
    bot.launch();
});

process.on('unhandledRejection', (reason) => console.error('Unhandled Rejection:', reason));
process.once('SIGINT', () => { bot.stop('SIGINT'); server.close(); });
process.once('SIGTERM', () => { bot.stop('SIGTERM'); server.close(); });