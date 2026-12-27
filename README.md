# Elevator Sales CRM

**A Smart, Secure, and User-Friendly Customer Relationship Management System for Elevator Sales and Business Operations.**

## 1. Project Overview

Elevator Sales CRM is a web-based Customer Relationship Management platform designed to simplify and manage elevator sales operations, customer information, leads, sales activities, and business performance.

The platform provides a centralized dashboard where administrators and sales teams can manage business activities, monitor user engagement, and track customer interactions.

It also includes user authentication, role-based access control, website visitor monitoring, and activity tracking to improve operational visibility and security.

## 2. Key Features

### User Authentication & Account Management
- User registration and account creation.
- Secure login and logout.
- Forgot password and password reset.
- Password validation.
- Session management.
- Role-based access control.
- Admin-controlled user permissions.

### Dashboard
- Centralized business overview.
- Important sales statistics.
- Customer and lead summaries.
- Sales performance monitoring.
- Quick navigation to CRM modules.

### Lead Management
- Create and manage sales leads.
- Store lead information.
- Update lead details.
- Track lead progress.
- Search and filter leads.

### Customer Management
- Maintain customer records.
- Store contact information.
- Manage customer details.
- Track customer interactions.

### Sales Management
- Manage sales activities.
- Track sales opportunities.
- Monitor sales progress.
- Maintain sales records.

### Website Visitor Analytics
- Track website visitors.
- Identify registered and guest visitors.
- Record first and last visit timestamps.
- Monitor visitor sessions.
- Track browser and device information.
- View total website visits.
- Monitor currently active users.

### User Activity Monitoring
- Track login and logout activities.
- Record user actions.
- Monitor pages visited.
- Calculate session duration.
- Maintain user activity history.

### Admin Panel
- Manage registered users.
- Control user roles and permissions.
- Access website analytics.
- View visitor records.
- Monitor user activities.
- Access administrative reports.

## 3. Technology Stack

The following technologies describe the intended project architecture. Update them to match the actual implementation.

| Layer | Technology |
|---|---|
| Frontend | React.js |
| Programming Language | JavaScript / TypeScript |
| Styling | CSS / Tailwind CSS |
| Backend | Node.js / Express.js |
| Database | Existing configured database |
| Authentication | Existing authentication provider |
| API | REST API |
| Version Control | Git & GitHub |
| Deployment | Configured hosting platform |

## 4. Project Structure

Example project structure:

```text
Elevator-Sales-CRM/
│
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── dashboard/
│   │   ├── authentication/
│   │   ├── analytics/
│   │   ├── services/
│   │   └── App.jsx
│   │
│   └── package.json
│
├── backend/
│   ├── controllers/
│   ├── routes/
│   ├── middleware/
│   ├── models/
│   ├── services/
│   └── server.js
│
├── database/
│   └── schema.sql
│
├── .env.example
├── .gitignore
└── README.md
```

*Actual directory names may differ depending on the implementation.*

## 5. Installation and Setup

### Prerequisites

Install the following:

- Node.js
- npm
- Git
- Visual Studio Code
- Configured database

### Step 1: Clone the Repository

```bash
git clone YOUR_GITHUB_REPOSITORY_URL
```

### Step 2: Open the Project

```bash
cd Elevator-Sales-CRM
```

### Step 3: Install Dependencies

For the frontend:

```bash
cd frontend
npm install
```

For the backend, if separate:

```bash
cd ../backend
npm install
```

### Step 4: Configure Environment Variables

Create `.env` files based on your application's configuration.

Example:

```env
PORT=3000
MONGODB_URI=YOUR_MONGODB_ATLAS_CONNECTION_STRING
JWT_SECRET=YOUR_SECURE_SECRET
```

Add other required authentication and API credentials according to your implementation.

Never upload actual passwords, API keys, or secret credentials to GitHub.

### Step 5: Run the Application

Start the backend:

```bash
npm run dev
```

Start the frontend in a separate terminal:

```bash
npm run dev
```

Open the local URL displayed by the frontend development server.

## 6. Database Management

The database stores application and user information.

Expected data categories include:

- User accounts
- User roles and permissions
- Customer records
- Sales leads
- Sales activities
- Website visitors
- Visitor sessions
- Page visit logs
- User activity logs
- Login history

All visitor analytics and activity statistics should be retrieved from actual database records rather than hardcoded sample data.

## 7. Security

The application aims to implement:

- Secure password handling.
- Protected application routes.
- Role-based authorization.
- Input validation.
- Secure session management.
- Restricted administrator access.
- Protection of sensitive user information.
- Environment-based secret management.

## 8. Deployment

The application can be deployed using hosting services compatible with its frontend, backend, and database architecture.

Before production deployment:

1. Configure production environment variables.
2. Connect the production database.
3. Configure authentication and allowed redirect URLs.
4. Verify frontend and backend API connectivity.
5. Enable HTTPS.
6. Test registration and login.
7. Verify visitor tracking.
8. Test role-based permissions.
9. Check all application routes.
10. Verify production database records.

## 9. Future Enhancements

- Advanced sales performance analytics.
- Automated customer follow-ups.
- Email and notification integration.
- Advanced reporting and data visualization.
- Export reports to PDF and Excel.
- Real-time user activity monitoring.
- Enhanced customer communication management.
- AI-powered sales insights.

## 10. Project Objective

The main objective of Elevator Sales CRM is to create an integrated platform that simplifies elevator sales management, improves customer relationship management, provides administrative control, and offers visibility into website and user activities.

## 11. Author

**Developed by:** Namrata Trimbake

**Project:** Elevator Sales CRM

---

*Elevator Sales CRM – Simplifying Sales Management, Customer Relationships, and Business Monitoring.*
