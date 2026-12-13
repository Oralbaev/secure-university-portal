import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'UNINET Developer Hub',
  description: 'Develop, review, and verify changes to the secure university portal.',
  base: '/secure-university-portal/',
  lang: 'en',
  appearance: true,
  themeConfig: {
    search: { provider: 'local' },
    nav: [
      { text: 'Quick Start', link: '/quick-start' },
      { text: 'Pipeline', link: '/pipeline' },
      { text: 'Troubleshooting', link: '/troubleshooting' },
    ],
    sidebar: [
      { text: 'Quick Start', link: '/quick-start' },
      { text: 'Project Structure & Architecture', link: '/architecture' },
      { text: 'Development Workflow & Code Review', link: '/workflow' },
      { text: 'Secure Coding & Secrets', link: '/secure-coding' },
      { text: 'AI Agent Sandbox', link: '/ai-agents' },
      { text: 'Incident Response', link: '/incident-response' },
      { text: 'Pipeline & Code Analysis', link: '/pipeline' },
      { text: 'Security Reports', link: '/security-reports' },
      { text: 'Secrets Management', link: '/secrets-management' },
      { text: 'Infrastructure & Deployment', link: '/infrastructure' },
      { text: 'Troubleshooting', link: '/troubleshooting' },
    ],
  },
});
