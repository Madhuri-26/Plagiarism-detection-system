const fs = require('fs');
const path = require('path');
const http = require('http');
const tls = require('tls');
const crypto = require('crypto');



loadEnvFile(path.join(__dirname, 'sendotp.env'));
loadEnvFile(path.join(__dirname, '.env'), true);

const { detectAiText, hasCopyleaksConfiguration } = require('./copyleaks-service');

const PORT = Number(process.env.PORT || 3000);
const FRONTEND_DIR = path.join(__dirname, 'Frontend');
const OTP_EXPIRY_MS = Number(process.env.OTP_EXPIRY_MINUTES || 5) * 60 * 1000;
const EMAIL_HOST = process.env.EMAIL_SMTP_HOST || 'smtp.gmail.com';
const EMAIL_PORT = Number(process.env.EMAIL_SMTP_PORT || 465);
const otpStore = new Map();

const MIME_TYPES = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8'
};

const PATH_ALIASES = {
    '/Frontend/html/login.html': '/html/login.html',
    '/Frontend/html/index.html': '/html/index.html',
    '/Frontend/html/about.html': '/html/about.html',
    '/frontend/html/login.html': '/html/login.html',
    '/frontend/html/index.html': '/html/index.html',
    '/frontend/html/about.html': '/html/about.html'
};



const server = http.createServer(async (req, res) => {
    try {
        if (req.method === 'OPTIONS') {
            setCorsHeaders(res);
            res.writeHead(204);
            res.end();
            return;
        }

        const requestUrl = new URL(req.url, `http://${req.headers.host}`);
        const apiPath = normalizeRequestPath(requestUrl.pathname);

        if (req.method === 'GET' && apiPath === '/api/health') {
            return sendJson(res, 200, {
                ok: true,
                emailConfigured: hasEmailConfiguration(),
                senderEmail: process.env.OTP_EMAIL_FROM || '',
                ngrokPublicUrl: process.env.NGROK_PUBLIC_URL || '',
                copyleaksConfigured: hasCopyleaksConfiguration(),
                copyleaksSandbox: String(process.env.COPYLEAKS_SANDBOX || 'true').toLowerCase() !== 'false'
            });
        }

        if (req.method === 'POST' && apiPath === '/api/scan/ai-detection') {
            const body = await readJsonBody(req);
            return handleAiDetection(res, body);
        }

        if (req.method === 'POST' && apiPath === '/api/auth/otp/send') {
            const body = await readJsonBody(req);
            return handleSendOtp(res, body);
        }

        if (req.method === 'POST' && apiPath === '/api/auth/otp/verify') {
            const body = await readJsonBody(req);
            return handleVerifyOtp(res, body);
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return sendJson(res, 405, { error: 'Method not allowed.' });
        }

        const staticPath = normalizeRequestPath(requestUrl.pathname);
        if (staticPath !== requestUrl.pathname && req.method === 'GET') {
            res.writeHead(302, { Location: staticPath });
            res.end();
            return;
        }

        return serveStaticFile(staticPath, res);
    } catch (error) {
        console.error(error);
        return sendJson(res, 500, { error: 'Internal server error.' });
    }
});

server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
        console.error(`Port ${PORT} is already in use. Close the other PlagGuard window or set PORT in sendotp.env.`);
    } else {
        console.error(error.message);
    }
    process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`PlagGuard is running at http://localhost:${PORT}/html/login.html`);
    console.log('Keep this window open while using the app.');
    if (hasEmailConfiguration()) {
        console.log(`Email OTP: ready (sender ${process.env.OTP_EMAIL_FROM}).`);
    } else {
        console.log('Email OTP: not configured. Edit sendotp.env or .env, then restart this server.');
    }

    if (hasCopyleaksConfiguration()) {
        const sandbox = String(process.env.COPYLEAKS_SANDBOX || 'true').toLowerCase() !== 'false';
        console.log(`Copyleaks AI detection: ready (sandbox ${sandbox ? 'on' : 'off'}).`);
    } else {
        console.log('Copyleaks AI detection: not configured. Set COPYLEAKS_EMAIL and COPYLEAKS_API_KEY in .env.');
    }
});

setInterval(() => {
    const now = Date.now();
    for (const [requestId, record] of otpStore.entries()) {
        if (record.expiresAt <= now) {
            otpStore.delete(requestId);
        }
    }
}, 60 * 1000).unref();

async function handleAiDetection(res, body) {
    const text = String(body?.text || '').trim();

    if (!text) {
        return sendJson(res, 400, { error: 'Text is required for AI detection.' });
    }

    if (!hasCopyleaksConfiguration()) {
        return sendJson(res, 500, {
            error: 'Copyleaks is not configured. Set COPYLEAKS_EMAIL and COPYLEAKS_API_KEY in .env.'
        });
    }

    try {
        const result = await detectAiText(text, {
            sandbox: typeof body?.sandbox === 'boolean' ? body.sandbox : undefined
        });
        return sendJson(res, 200, result);
    } catch (error) {
        const message = error?.response?.data?.message || error?.message || 'Copyleaks AI detection failed.';
        console.error('Copyleaks error:', message);
        return sendJson(res, 502, { error: message });
    }
}

async function handleSendOtp(res, body) {
    const phoneNumber = String(body?.phoneNumber || '').trim();
    const email = String(body?.email || '').trim().toLowerCase();

    if (!/^\+\d{10,15}$/.test(phoneNumber)) {
        return sendJson(res, 400, { error: 'Phone number must include a valid country code.' });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return sendJson(res, 400, { error: 'Enter a valid email address for OTP delivery.' });
    }

    try {
        validateEmailConfiguration();

        const requestId = crypto.randomUUID();
        const otp = String(crypto.randomInt(100000, 1000000));
        const expiresAt = Date.now() + OTP_EXPIRY_MS;

        await sendOtpEmail({
            to: email,
            phoneNumber,
            otp,
            expiresAt
        });

        otpStore.set(requestId, {
            phoneNumber,
            email,
            otpHash: hashOtp(otp),
            expiresAt,
            attempts: 0
        });

        return sendJson(res, 200, {
            requestId,
            maskedPhone: maskPhoneNumber(phoneNumber),
            maskedEmail: maskEmail(email),
            expiresAt
        });
    } catch (error) {
        const statusCode = error.message.startsWith('Missing email OTP configuration') ? 500 : 502;
        return sendJson(res, statusCode, { error: error.message });
    }
}

function handleVerifyOtp(res, body) {
    const requestId = String(body?.requestId || '').trim();
    const phoneNumber = String(body?.phoneNumber || '').trim();
    const email = String(body?.email || '').trim().toLowerCase();
    const otp = String(body?.otp || '').trim();

    if (!requestId || !phoneNumber || !email || !otp) {
        return sendJson(res, 400, { error: 'Request ID, phone number, email, and OTP are required.' });
    }

    const record = otpStore.get(requestId);
    if (!record) {
        return sendJson(res, 404, { error: 'OTP session not found. Please request a new OTP.' });
    }

    if (record.phoneNumber !== phoneNumber || record.email !== email) {
        return sendJson(res, 400, { error: 'Phone number or email does not match this OTP request.' });
    }

    if (record.expiresAt < Date.now()) {
        otpStore.delete(requestId);
        return sendJson(res, 410, { error: 'OTP expired. Please request a new OTP.' });
    }

    record.attempts += 1;
    if (record.attempts > 5) {
        otpStore.delete(requestId);
        return sendJson(res, 429, { error: 'Too many OTP attempts. Please request a new OTP.' });
    }

    const suppliedHash = hashOtp(otp);
    const isMatch = crypto.timingSafeEqual(Buffer.from(suppliedHash), Buffer.from(record.otpHash));
    if (!isMatch) {
        return sendJson(res, 401, { error: 'Incorrect OTP. Please try again.' });
    }

    otpStore.delete(requestId);
    return sendJson(res, 200, { verified: true });
}

function normalizeRequestPath(pathname) {
    const lower = pathname.toLowerCase();
    if (PATH_ALIASES[pathname]) {
        return PATH_ALIASES[pathname];
    }
    if (PATH_ALIASES[lower]) {
        return PATH_ALIASES[lower];
    }
    if (lower.startsWith('/frontend/')) {
        return pathname.replace(/^\/frontend/i, '');
    }
    return pathname;
}

function setCorsHeaders(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function serveStaticFile(requestPath, res) {
    let normalizedPath = requestPath === '/' ? '/html/login.html' : requestPath;
    normalizedPath = path.normalize(normalizedPath).replace(/^(\.\.[/\\])+/, '');

    const filePath = path.join(FRONTEND_DIR, normalizedPath);
    const resolvedFilePath = path.resolve(filePath);

    if (!resolvedFilePath.startsWith(path.resolve(FRONTEND_DIR))) {
        return sendJson(res, 403, { error: 'Forbidden.' });
    }

    fs.stat(resolvedFilePath, (statError, stats) => {
        if (statError || !stats.isFile()) {
            return sendJson(res, 404, { error: 'File not found.' });
        }

        const extension = path.extname(resolvedFilePath).toLowerCase();
        res.writeHead(200, {
            'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
            'Cache-Control': 'no-store'
        });

        fs.createReadStream(resolvedFilePath).pipe(res);
    });
}

function readJsonBody(req) {
    return new Promise((resolve, reject) => {
        let raw = '';

        req.on('data', (chunk) => {
            raw += chunk;
            if (raw.length > 1e6) {
                req.destroy();
                reject(new Error('Payload too large.'));
            }
        });

        req.on('end', () => {
            try {
                resolve(raw ? JSON.parse(raw) : {});
            } catch (error) {
                reject(new Error('Invalid JSON body.'));
            }
        });

        req.on('error', reject);
    });
}

function sendJson(res, statusCode, payload) {
    setCorsHeaders(res);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(payload));
}

function loadEnvFile(filePath, overrideExisting = false) {
    if (!fs.existsSync(filePath)) {
        return;
    }

    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
            continue;
        }

        const separatorIndex = trimmed.indexOf('=');
        if (separatorIndex === -1) {
            continue;
        }

        const key = trimmed.slice(0, separatorIndex).trim();
        const value = trimmed.slice(separatorIndex + 1).trim();
        if (overrideExisting || !(key in process.env) || process.env[key] === '') {
            process.env[key] = value;
        }
    }
}

function validateEmailConfiguration() {
    normalizeEmailConfiguration();
    const missing = getMissingEmailConfigKeys();

    if (missing.length > 0) {
        throw new Error(`Missing email OTP configuration: ${missing.join(', ')}.`);
    }
}

function hasEmailConfiguration() {
    normalizeEmailConfiguration();
    return getMissingEmailConfigKeys().length === 0;
}

function normalizeEmailConfiguration() {
    if (process.env.OTP_EMAIL_FROM) {
        process.env.OTP_EMAIL_FROM = process.env.OTP_EMAIL_FROM.trim();
    }
    if (process.env.OTP_EMAIL_USERNAME) {
        process.env.OTP_EMAIL_USERNAME = process.env.OTP_EMAIL_USERNAME.trim();
    }
    if (process.env.OTP_EMAIL_PASSWORD) {
        process.env.OTP_EMAIL_PASSWORD = process.env.OTP_EMAIL_PASSWORD.replace(/\s+/g, '');
    }
}

function getMissingEmailConfigKeys() {
    const placeholderPatterns = {
        OTP_EMAIL_FROM: ['yourgmail@gmail.com'],
        OTP_EMAIL_USERNAME: ['yourgmail@gmail.com'],
        OTP_EMAIL_PASSWORD: ['your_16_character_gmail_app_password']
    };

    return ['OTP_EMAIL_FROM', 'OTP_EMAIL_USERNAME', 'OTP_EMAIL_PASSWORD']
        .filter((key) => {
            const value = String(process.env[key] || '').trim();
            if (!value) {
                return true;
            }

            return (placeholderPatterns[key] || []).includes(value);
        });
}

function hashOtp(otp) {
    return crypto.createHash('sha256').update(otp).digest('hex');
}

function maskPhoneNumber(phoneNumber) {
    return phoneNumber.replace(/.(?=.{4})/g, (char, index) => (index < 3 ? char : '•'));
}

function maskEmail(email) {
    const [localPart, domain] = email.split('@');
    if (!localPart || !domain) {
        return email;
    }

    const visible = localPart.slice(0, 2);
    return `${visible}${'•'.repeat(Math.max(localPart.length - 2, 1))}@${domain}`;
}

async function sendOtpEmail({ to, phoneNumber, otp, expiresAt }) {
    const from = process.env.OTP_EMAIL_FROM;
    const username = process.env.OTP_EMAIL_USERNAME;
    const password = process.env.OTP_EMAIL_PASSWORD;
    const expiryMinutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60000));

    const subject = 'Your PlagGuard email OTP';
    const bodyText = [
        'Hello,',
        '',
        `Use this OTP to sign in to PlagGuard: ${otp}`,
        `Phone number: ${phoneNumber}`,
        `Email: ${to}`,
        `Validity: ${expiryMinutes} minute(s)`,
        '',
        'If you did not request this OTP, you can ignore this email.',
        '',
        'PlagGuard'
    ].join('\r\n');

    const socket = tls.connect({
        host: EMAIL_HOST,
        port: EMAIL_PORT,
        servername: EMAIL_HOST
    });

    await waitForSmtpCode(socket, 220);
    await sendSmtpCommand(socket, `EHLO localhost`, 250);
    await sendSmtpCommand(socket, 'AUTH LOGIN', 334);
    await sendSmtpCommand(socket, Buffer.from(username).toString('base64'), 334);
    await sendSmtpCommand(socket, Buffer.from(password).toString('base64'), 235);
    await sendSmtpCommand(socket, `MAIL FROM:<${from}>`, 250);
    await sendSmtpCommand(socket, `RCPT TO:<${to}>`, 250);
    await sendSmtpCommand(socket, 'DATA', 354);

    const message = [
        `From: PlagGuard <${from}>`,
        `To: <${to}>`,
        `Subject: ${subject}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset="UTF-8"',
        '',
        bodyText,
        '.'
    ].join('\r\n');

    await sendSmtpCommand(socket, message, 250);
    await sendSmtpCommand(socket, 'QUIT', 221);
    socket.end();
}

function waitForSmtpCode(socket, expectedCode) {
    return new Promise((resolve, reject) => {
        let buffer = '';

        const cleanup = () => {
            socket.removeListener('data', onData);
            socket.removeListener('error', onError);
        };

        const onError = (error) => {
            cleanup();
            reject(error);
        };

        const onData = (chunk) => {
            buffer += chunk.toString('utf8');
            const lines = buffer.split(/\r?\n/).filter(Boolean);
            const lastLine = lines[lines.length - 1] || '';

            if (!/^\d{3} /.test(lastLine)) {
                return;
            }

            cleanup();
            const actualCode = Number(lastLine.slice(0, 3));
            if (actualCode !== expectedCode) {
                reject(new Error(`Email OTP delivery failed: ${lastLine}`));
                return;
            }

            resolve(lastLine);
        };

        socket.on('data', onData);
        socket.on('error', onError);
    });
}

async function sendSmtpCommand(socket, command, expectedCode) {
    socket.write(`${command}\r\n`);
    return waitForSmtpCode(socket, expectedCode);
}
