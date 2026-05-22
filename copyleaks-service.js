const crypto = require('crypto');
const { Copyleaks, CopyleaksNaturalLanguageSubmissionModel } = require('plagiarism-checker');

const PLACEHOLDER_VALUES = {
    COPYLEAKS_EMAIL: ['your_copyleaks_email@example.com'],
    COPYLEAKS_API_KEY: ['your_copyleaks_api_key']
};

let cachedAuth = null;
let cachedAuthExpiresAt = 0;

function hasCopyleaksConfiguration() {
    const email = String(process.env.COPYLEAKS_EMAIL || '').trim();
    const apiKey = String(process.env.COPYLEAKS_API_KEY || '').trim();

    if (!email || !apiKey) {
        return false;
    }

    if (PLACEHOLDER_VALUES.COPYLEAKS_EMAIL.includes(email)) {
        return false;
    }

    if (PLACEHOLDER_VALUES.COPYLEAKS_API_KEY.includes(apiKey)) {
        return false;
    }

    return true;
}

function useSandboxMode(override) {
    if (typeof override === 'boolean') {
        return override;
    }

    return String(process.env.COPYLEAKS_SANDBOX || 'true').toLowerCase() !== 'false';
}

async function loginToCopyleaks() {
    const email = process.env.COPYLEAKS_EMAIL;
    const apiKey = process.env.COPYLEAKS_API_KEY;
    const copyleaks = new Copyleaks();

    return copyleaks.loginAsync(email, apiKey);
}

async function getAuthToken() {
    if (cachedAuth && Date.now() < cachedAuthExpiresAt) {
        return cachedAuth;
    }

    const loginResult = await loginToCopyleaks();
    cachedAuth = loginResult;
    cachedAuthExpiresAt = Date.now() + 50 * 60 * 1000;
    return loginResult;
}

async function detectAiText(text, options = {}) {
    if (!hasCopyleaksConfiguration()) {
        throw new Error('Copyleaks is not configured. Set COPYLEAKS_EMAIL and COPYLEAKS_API_KEY in .env.');
    }

    const trimmed = String(text || '').trim();
    if (trimmed.length < 80) {
        throw new Error('Text must be at least 80 characters for Copyleaks AI detection.');
    }

    const authToken = await getAuthToken();
    const copyleaks = new Copyleaks();
    const submission = new CopyleaksNaturalLanguageSubmissionModel(trimmed);
    submission.sandbox = useSandboxMode(options.sandbox);

    const scanId = `plag-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const response = await copyleaks.aiDetectionClient.submitNaturalTextAsync(authToken, scanId, submission);

    const aiFraction = response?.summary?.ai;
    const humanFraction = response?.summary?.human;

    return {
        scanId,
        sandbox: submission.sandbox,
        aiScore: typeof aiFraction === 'number' ? Math.round(aiFraction * 100) : null,
        humanScore: typeof humanFraction === 'number' ? Math.round(humanFraction * 100) : null,
        summary: response?.summary || null
    };
}

module.exports = {
    detectAiText,
    hasCopyleaksConfiguration,
    loginToCopyleaks
};
