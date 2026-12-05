# Student Personal Management System

## Master Development Plan

**Project Type:** Web Application + Progressive Web App (PWA) + Android APK  
**Working Project Name:** Student Life (Temporary)  
**Business Model:** Freemium SaaS (Free + Premium Subscription)  
**Primary Language:** English  
**Initial Currency:** MMK  
**Backend Strategy:** Firebase First, Supabase as a Future Alternative

---

# 1. Project Overview

Build a modern Student Personal Management System that helps students organize their academic activities, study routines, personal finances, goals, habits, knowledge, and career development in one application.

The application must be more than a static website. It must function as a responsive web application, support PWA installation, provide offline capabilities, and be designed for future Android APK packaging.

The product will follow a Freemium business model:

- Free Plan: Essential features with reasonable usage limits.
- Premium Plan: All advanced features, unlimited usage limits, smart automation, advanced analytics, AI tools, and enhanced cloud services.

The application should be designed for future commercial use with multiple registered users.

## Main Objectives

1. Provide students with an all-in-one personal management platform.
2. Help users improve study productivity and time management.
3. Track academic progress, assignments, and deadlines.
4. Manage personal income and expenses.
5. Track personal goals and habits.
6. Provide useful analytics and progress reports.
7. Offer Premium features through subscriptions.
8. Support offline usage and data synchronization.
9. Prepare the architecture for future Android distribution.

---

# 2. Technology Stack

Use a lightweight architecture and avoid unnecessary dependencies.

## Frontend

- HTML5
- CSS3
- Vanilla JavaScript (ES Modules)
- Responsive design
- Progressive Web App (PWA)
- Service Worker
- IndexedDB for local application data

Do not introduce React, Vue, Angular, or other frontend frameworks unless explicitly approved.

## Backend

Primary backend:

- Firebase Authentication
- Cloud Firestore
- Firebase Security Rules

Future alternative:

- Supabase Authentication
- Supabase PostgreSQL

Important: Build a backend abstraction layer so that application modules do not directly depend on Firebase-specific implementations.

## Hosting

Initial hosting options:

- Netlify Free
- Firebase Hosting (if appropriate)

## Android

Use Capacitor in a later development phase to package the PWA/web application as an Android APK.

Do not start Android packaging until the web application is stable.

## Development Constraints

- Prefer free-tier services.
- Avoid paid services during initial development.
- Do not enable Firebase Blaze billing without explicit approval.
- Do not assume Firebase Storage is available under the desired free-tier configuration.
- Avoid unnecessary Node.js dependencies.
- Keep the application maintainable and modular.

---

# 3. Application Architecture

Use a modular architecture.

Suggested folder structure:

```text
student-life/
│
├── index.html
├── manifest.json
├── service-worker.js
│
├── assets/
│   ├── icons/
│   ├── images/
│   └── fonts/
│
├── css/
│   ├── main.css
│   ├── components.css
│   ├── dashboard.css
│   └── responsive.css
│
├── js/
│   ├── app.js
│   ├── router.js
│   ├── config.js
│   │
│   ├── core/
│   │   ├── state.js
│   │   ├── event-bus.js
│   │   ├── storage.js
│   │   └── utilities.js
│   │
│   ├── services/
│   │   ├── auth-service.js
│   │   ├── database-service.js
│   │   ├── subscription-service.js
│   │   ├── payment-service.js
│   │   ├── sync-service.js
│   │   └── notification-service.js
│   │
│   ├── modules/
│   │   ├── dashboard/
│   │   ├── academic/
│   │   ├── study/
│   │   ├── knowledge/
│   │   ├── personal/
│   │   ├── career/
│   │   ├── reports/
│   │   └── settings/
│   │
│   ├── admin/
│   │   ├── admin-dashboard.js
│   │   ├── user-management.js
│   │   ├── payment-management.js
│   │   └── subscription-management.js
│   │
│   └── firebase/
│       ├── firebase-config.js
│       ├── firebase-auth.js
│       └── firestore-adapter.js
│
├── docs/
│   ├── plan.md
│   ├── database-schema.md
│   └── security-rules.md
│
└── README.md
```

This is a suggested structure. Adjust it when necessary, but preserve clear separation between UI, business logic, storage, and backend services.

---

# 4. Main Application Modules

The application will contain the following modules.

## 4.1 Dashboard

Provide an overview of the user's personal and academic activities.

Features:

- Today's tasks
- Upcoming deadlines
- Study time summary
- Daily productivity overview
- Recent notes
- Finance summary
- Goal progress
- Habit tracking overview
- Quick actions

Free:

- Basic dashboard and essential summaries.

Premium:

- Custom dashboard
- Advanced productivity insights
- Smart recommendations
- Additional dashboard widgets.

## 4.2 Academic Management

Help students manage their academic activities.

Features:

- My Courses
- Assignments
- Discussions
- Quizzes and Exams
- Reading List
- Grades and GPA
- Academic Resources

Assignment statuses:

- Not Started
- In Progress
- Ready for Review
- Submitted
- Graded

Each assignment should support:

- Title
- Course
- Description
- Type
- Deadline
- Priority
- Estimated workload
- Status
- Reference links
- Personal notes
- Score and feedback

Free:

- Basic course and assignment management.
- Limited course usage.

Premium:

- Advanced academic tracking.
- Advanced progress insights.
- Unlimited course management.
- Advanced academic reports.

## 4.3 Study Management

Features:

- Pomodoro Study Timer
- Study Session Log
- Study Schedule
- Study Goals
- Topic Progress
- Focus Tracker
- Study Analytics

The Study Timer should support:

- 25-minute focus sessions
- Short breaks
- Long breaks
- Custom timer durations
- Start, pause, resume, and reset
- Session history

Free:

- Basic Pomodoro timer.
- Basic study session history.
- Basic weekly statistics.

Premium:

- Advanced study analytics.
- Study performance trends.
- Advanced scheduling.
- Smart study recommendations.

## 4.4 Knowledge Management

Features:

- Notes
- Knowledge Base
- Vocabulary
- Code Library
- Reading Tracker
- Learning Resources

Free:

- Basic note creation and editing.
- Limited notes.
- Basic reading tracker.

Premium:

- Unlimited notes.
- Advanced organization.
- Advanced search and filtering.
- Extended knowledge management features.

## 4.5 Personal Life Management

Features:

- Personal Finance Tracker
- Goals
- Habits
- Daily Reflection
- Personal Calendar
- Document Manager

Finance Tracker:

- Income
- Expenses
- Categories
- Transactions
- Monthly balance
- Basic summaries

Default currency: MMK.

Free:

- Basic income and expense tracking.
- Basic financial summaries.
- Limited active goals and habits.

Premium:

- Advanced financial reports.
- Monthly and yearly analytics.
- Advanced goals and habit analytics.
- Additional tracking capabilities.

## 4.6 Career Development

Features:

- Skills
- Online Courses
- Certificates
- Projects
- CV and Portfolio Checklist
- Job Applications

Free:

- Basic career records and skill tracking.

Premium:

- Advanced career progress tracking.
- Advanced reports.
- Additional career organization tools.

## 4.7 Smart Automation

Create a rule-based automation system first.

Examples:

- Upcoming assignment reminders.
- Deadline warnings.
- Overdue task detection.
- Study suggestions.
- Goal progress reminders.
- Habit reminders.
- Weekly productivity summaries.
- Budget warnings.

Premium:

- Smart Daily Planner.
- Advanced reminders.
- Priority-based task suggestions.
- Advanced planning and recommendations.

Do not require an AI API for basic automation.

AI-powered features will be introduced separately because they may create recurring API costs.

## 4.8 Reports and Analytics

Free:

- Basic weekly study statistics.
- Basic task completion summary.

Premium:

- Weekly, monthly, and yearly reports.
- Study performance analytics.
- Productivity trends.
- Academic progress reports.
- Financial analytics.
- Goal and habit performance.
- CSV and PDF export.

---

# 5. Freemium Business Model

The application must have two subscription levels.

## 5.1 Free Plan

Price: 0 MMK

Free users can access:

- Dashboard
- Basic Academic Management
- Basic Study Management
- Basic Pomodoro Timer
- Basic Notes
- Basic Finance Tracker
- Basic Goals and Habits
- Basic Calendar
- Basic Reading Tracker
- Basic Weekly Statistics
- Manual JSON Backup and Restore
- Essential application features

Suggested usage limits:

| Feature      | Free Limit |
| ------------ | ---------: |
| Courses      |          5 |
| Notes        |         50 |
| Active Goals |          5 |
| Habits       |          5 |

These limits must be configurable in the application rather than hardcoded throughout the UI.

## 5.2 Premium Plan

Premium includes ALL advanced features.

Features:

1. Smart Daily Planner
2. Advanced Study Analytics
3. Monthly and Yearly Reports
4. Advanced Study Scheduling
5. Smart Reminders and Notifications
6. Unlimited Notes and Knowledge Base
7. Advanced Academic Tracking
8. Advanced Goals and Habit Analytics
9. Advanced Financial Reports
10. CSV and PDF Export
11. Career and Skill Development Tools
12. AI Study Assistant
13. Advanced Cloud Backup and Sync
14. Unlimited Usage Limits
15. Custom Dashboard

Premium users should have access to all Premium features without separate feature purchases.

## 5.3 Subscription Pricing

Initial suggested prices:

| Plan            | Suggested Price |
| --------------- | --------------: |
| Monthly Premium |       3,000 MMK |
| Yearly Premium  |      30,000 MMK |

These are provisional prices and must remain configurable.

Do not integrate automatic online payment gateways in the first release.

## 5.4 Subscription Rules

Subscription statuses:

- Free
- Pending
- Active
- Expired
- Rejected
- Cancelled

Rules:

- New users automatically receive Free access.
- Premium access requires an approved subscription.
- Monthly subscriptions expire after their paid period.
- Yearly subscriptions expire after their paid period.
- Expired Premium users return to Free access.
- Never delete user data when a Premium subscription expires.
- Premium-only features should become restricted after expiry.
- Users must retain access to their existing records and basic data export.

---

# 6. Authentication System

Use Firebase Authentication initially.

Required features:

- User Registration
- Email and Password Login
- Email Verification
- Forgot Password
- Password Reset
- Logout
- User Profile
- Authentication State Management

Google Sign-In may be added later.

Avoid Phone OTP in the initial version because of potential SMS costs and regional availability issues.

Every user must have an individual UID.

User data must be isolated by authenticated user identity.

---

# 7. Payment and Admin Approval System

The first payment system will use manual admin approval.

Potential payment methods:

- KBZPay
- WavePay
- Bank Transfer

Payment methods must be configurable.

## User Payment Flow

1. User selects Monthly or Yearly Premium.
2. User views payment instructions.
3. User makes a payment outside the application.
4. User submits a payment request.
5. Admin reviews the request.
6. Admin approves or rejects it.
7. If approved, Premium subscription becomes active.
8. User can view subscription status and expiry date.

Payment request fields:

- User UID
- Plan
- Amount
- Payment Method
- Transaction Reference
- Payment Date
- Submitted At
- Status
- Admin Note

Do not require Firebase Storage for payment screenshots in the initial version.

If screenshots are supported later, first evaluate storage costs and backend requirements.

## Admin Dashboard

Admin features:

- Dashboard Overview
- User Management
- Payment Requests
- Approve Payments
- Reject Payments
- Subscription Management
- View Subscription Expiry
- View Payment History
- Manage Plan Prices
- Manage Payment Instructions
- Basic Audit Logs

Security requirements:

- Only authorized administrators can access admin functions.
- Never trust a client-side admin flag.
- Never allow users to approve their own payment requests.
- Admin approval must be protected by secure backend authorization and Firestore Security Rules.
- Do not expose private payment or user information to other users.

If secure administrative approval cannot be implemented safely with the chosen free-tier architecture, stop and explain the limitation before implementing a workaround.

---

# 8. Database Design

Use Cloud Firestore initially.

Suggested logical data structure:

```text
users/{uid}
    profile
    preferences

users/{uid}/courses/{courseId}

users/{uid}/assignments/{assignmentId}

users/{uid}/studySessions/{sessionId}

users/{uid}/notes/{noteId}

users/{uid}/transactions/{transactionId}

users/{uid}/goals/{goalId}

users/{uid}/habits/{habitId}

users/{uid}/calendarEvents/{eventId}

users/{uid}/readingItems/{readingId}

users/{uid}/skills/{skillId}

users/{uid}/projects/{projectId}

users/{uid}/notifications/{notificationId}

users/{uid}/subscriptions/{subscriptionId}

paymentRequests/{requestId}

adminAuditLogs/{logId}

appConfig/{configId}
```

Important:

- Each user's private records must be accessible only to that user and authorized administrators where necessary.
- Use server timestamps when appropriate.
- Include createdAt and updatedAt fields.
- Validate data types and required fields.
- Avoid storing unnecessary duplicated data.
- Design indexes for common queries.
- Keep subscription and admin authorization protected.

The exact schema must be documented in `docs/database-schema.md`.

---

# 9. Offline-First Architecture

The application should remain useful when internet access is unavailable.

Requirements:

- Cache application assets using Service Worker.
- Store user-generated records locally using IndexedDB.
- Support offline viewing and editing.
- Synchronize local changes when internet access returns.
- Show online/offline status.
- Show synchronization status.
- Handle synchronization conflicts safely.
- Avoid accidental data loss.

Do not rely exclusively on browser LocalStorage for the main application database.

Cloud Firestore offline persistence may be used where appropriate, but the overall data architecture should support a future backend replacement.

---

# 10. Backend Abstraction and Migration Strategy

Do not allow frontend modules to directly call Firebase APIs.

Use service interfaces such as:

```javascript
authService.register();
authService.login();
authService.logout();

databaseService.create();
databaseService.read();
databaseService.update();
databaseService.delete();

subscriptionService.getStatus();
subscriptionService.checkAccess();

syncService.sync();
syncService.getStatus();
```

Firebase will implement the initial backend.

A future Supabase adapter should be possible without rewriting every application module.

Document any Firebase-specific dependencies that cannot be abstracted.

---

# 11. Security and Privacy

Security is a priority because this application will handle personal user information.

Requirements:

- Firebase Authentication.
- Firestore Security Rules.
- User-level data isolation.
- Secure administrator authorization.
- Subscription entitlement validation.
- Input validation.
- Safe error handling.
- No exposed private API keys.
- No sensitive credentials in source code.
- No client-side-only authorization.
- No unauthorized access to payment requests.
- Secure data export and deletion.

Prepare:

- Privacy Policy
- Terms of Service
- Account Deletion
- Data Export
- Support Contact

Do not claim the application is production-secure until the relevant security tests have passed.

---

# 12. User Interface and Experience

Design direction:

- Modern
- Clean
- Professional
- Minimal
- Student-friendly
- Responsive
- Easy to navigate

Use English for the application interface.

Design requirements:

- Desktop sidebar navigation.
- Mobile-friendly navigation.
- Responsive dashboard.
- Consistent typography.
- Consistent spacing.
- Reusable components.
- Light and Dark themes.
- Clear loading states.
- Empty states.
- Error messages.
- Confirmation dialogs.
- Accessible form controls.

Premium features should display clear Premium indicators.

Do not make Free features unnecessarily difficult to use.

---

# 13. Development Phases

Development must be completed in manageable phases.

## Phase 1: Foundation

- Project structure.
- Responsive layout.
- Navigation.
- Reusable UI components.
- Routing.
- Basic dashboard.
- PWA foundation.

## Phase 2: Core Features

- Academic Management.
- Study Management.
- Knowledge Management.
- Personal Finance.
- Goals and Habits.
- Calendar.
- Local IndexedDB storage.

## Phase 3: Firebase Integration

- Firebase configuration.
- Authentication.
- Firestore integration.
- User-specific data.
- Security Rules.
- Online and offline synchronization.

Before continuing, test Firebase access from Myanmar networks.

## Phase 4: Freemium System

- Free and Premium feature configuration.
- Usage limits.
- Subscription status.
- Feature access control.
- Premium upgrade interface.

## Phase 5: Payment and Admin System

- Payment instructions.
- Payment request submission.
- Admin dashboard.
- Payment approval and rejection.
- Subscription activation.
- Expiry management.
- Audit logs.

## Phase 6: Advanced Premium Features

- Smart Daily Planner.
- Advanced Analytics.
- Advanced Reports.
- Advanced Scheduling.
- Smart Notifications.
- Advanced Finance Reports.
- Advanced Export.
- Career Development Tools.

## Phase 7: AI Features

- AI Study Assistant.
- AI Study Recommendations.
- AI-powered planning.

AI features must be optional and must have configurable usage limits to control API costs.

Do not enable paid AI services without explicit approval.

## Phase 8: Testing and Release

- Functional testing.
- Authentication testing.
- Security testing.
- Payment workflow testing.
- Offline testing.
- Synchronization testing.
- Responsive testing.
- Performance testing.
- PWA installation testing.

## Phase 9: Android Packaging

- Capacitor setup.
- Android configuration.
- APK generation.
- Android testing.

Google Play Store publishing is postponed until a later stage.

---

# 14. Important Development Rules for Codex

Follow these rules throughout development.

1. Read this `plan.md` before starting work.
2. Inspect the existing project files before changing anything.
3. Do not delete or overwrite existing working features without approval.
4. Do not change unrelated code.
5. Work in small, testable phases.
6. Keep the project structure modular.
7. Do not create unnecessary files.
8. Do not duplicate existing functionality.
9. Use reusable components.
10. Keep Free and Premium feature definitions centralized.
11. Never hardcode subscription prices throughout the application.
12. Never rely only on frontend checks for security.
13. Do not introduce paid services without approval.
14. Do not enable Firebase Blaze billing without approval.
15. Do not implement AI API calls until explicitly approved.
16. Document important architectural decisions.
17. Test each phase before moving to the next phase.
18. Report completed work, modified files, known issues, and remaining tasks.

If a requirement is unclear, explain the issue and ask before making a major architectural decision.

---

# 15. Definition of a Successful First Release

The first usable release should provide:

- Working user registration and login.
- Personal dashboard.
- Academic management.
- Study timer and tracking.
- Notes.
- Finance tracking.
- Goals and habits.
- Calendar.
- Local data persistence.
- Firebase synchronization.
- Offline support.
- Free and Premium access control.
- Subscription request workflow.
- Protected Admin Dashboard.
- Responsive PWA installation.

Advanced AI features and Android packaging can be completed in later phases.

---

# 16. Final Product Vision

The long-term goal is to build a reliable all-in-one personal management platform for students.

The product should help users:

- Study smarter.
- Manage time effectively.
- Track academic performance.
- Control personal finances.
- Build productive habits.
- Organize knowledge.
- Develop professional skills.
- Achieve personal goals.

The application should provide genuine value to Free users while making Premium features worth paying for.

**Build a useful product first, then improve it through real user feedback.**
