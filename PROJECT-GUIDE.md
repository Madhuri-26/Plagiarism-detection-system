# PlagGuard: Plagiarism Detection System

PlagGuard is a web-based plagiarism detection project with registration, login, email OTP login, document upload, similarity scoring, and PDF report generation.

## Features

- User registration with name, email, phone number, and password
- Login with email, user name, and password
- Continue with Email OTP using the local Node.js server
- Upload and scan `.pdf`, `.docx`, and `.txt` files
- Paste text or load sample text for quick scanning
- Similarity percentage with plagiarism risk status
- Grammar, spelling, punctuation, readability, word count, and matched-source metrics
- Downloadable PDF plagiarism report
- Responsive layout for mobile screens

## How To Run

1. Open this project folder.
2. Double-click `start-plagguard.bat`.
3. Open `http://localhost:3000/html/login.html`.
4. Register or log in.
5. Upload a PDF/DOCX/TXT file and click `Start File Scan`.
6. Click `Generate PDF Report` after the result appears.

## Email OTP Setup

The OTP system sends a real email through Gmail SMTP.

1. Copy `.env.example` to `.env`, or edit `sendotp.env`.
2. Add:

```env
OTP_EMAIL_FROM=yourgmail@gmail.com
OTP_EMAIL_USERNAME=yourgmail@gmail.com
OTP_EMAIL_PASSWORD=your_16_character_gmail_app_password
EMAIL_SMTP_HOST=smtp.gmail.com
EMAIL_SMTP_PORT=465
```

Use a Gmail App Password, not your normal Gmail password. Gmail App Passwords require 2-Step Verification.

## Open On Phone

Use one of these options:

- Same Wi-Fi: run the project, find the computer IP address, then open `http://YOUR_COMPUTER_IP:3000/html/login.html` on the phone.
- Public link: double-click `start-ngrok.bat`, then open the ngrok forwarding URL on the phone.

## Important Note

This is a demo plagiarism detection system. The similarity percentage is calculated against a local sample document set inside `Frontend/js/script.js`. For a production-level system, connect the scanner to a larger academic/web corpus or a plagiarism-checking API.
