const fs = require('fs');
const path = require('path');
const { detectAiText, hasCopyleaksConfiguration } = require('./copyleaks-service');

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

loadEnvFile(path.join(__dirname, 'sendotp.env'));
loadEnvFile(path.join(__dirname, '.env'), true);

const sampleText =
    'Lions are social animals, living in groups called prides, typically consisting of several females, their offspring, and a few males. Female lions are the primary hunters, working together to catch prey. Lions are known for their strength, teamwork, and complex social structures.';

async function main() {
    if (!hasCopyleaksConfiguration()) {
        console.error('Set COPYLEAKS_EMAIL and COPYLEAKS_API_KEY in .env, then run: node test.js');
        process.exit(1);
    }

    try {
        const result = await detectAiText(sampleText);
        console.log('Copyleaks AI detection succeeded.');
        console.log('AI Score:', result.aiScore, '%');
        console.log('Human Score:', result.humanScore, '%');
        console.log('Sandbox mode:', result.sandbox);
    } catch (error) {
        console.error('Copyleaks test failed:', error.message || error);
        process.exit(1);
    }
}

main();
