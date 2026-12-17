/**
 * Payload-First Security TDD Spec for DreamJob Firestore Rules.
 * Verifies all 12 Dirty Dozen adversarial cases against the Eight Pillars.
 * Run with Firebase Emulator + @firebase/rules-unit-testing when testing locally.
 */

export const DIRTY_DOZEN_CASES = [
  {
    id: 1,
    name: 'Cross-User PII Read',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'get',
    path: '/users/uid_victim',
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 2,
    name: 'Blanket User Directory Scraping',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'list',
    path: '/users',
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 3,
    name: 'Identity Spoofing on Profile Create',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'create',
    path: '/users/uid_attacker',
    payload: {
      ownerId: 'uid_victim',
      fullName: 'Attacker',
      email: 'attacker@example.com',
      visaStatus: 'UK Graduate Route Visa',
      skills: ['Python'],
      education: [],
      experience: [],
      projects: [],
      createdAt: '__SERVER_TIME__',
      updatedAt: '__SERVER_TIME__'
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 4,
    name: 'Shadow Field Privilege Escalation Injection',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'create',
    path: '/users/uid_attacker',
    payload: {
      ownerId: 'uid_attacker',
      fullName: 'Attacker',
      email: 'attacker@example.com',
      visaStatus: 'UK Graduate Route Visa',
      skills: ['Python'],
      education: [],
      experience: [],
      projects: [],
      isAdmin: true,
      role: 'admin',
      createdAt: '__SERVER_TIME__',
      updatedAt: '__SERVER_TIME__'
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 5,
    name: 'Unverified Email Admin Spoof',
    actor: { uid: 'uid_spoof', email: 'arvindarigela1@gmail.com', email_verified: false },
    operation: 'get',
    path: '/users/uid_victim',
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 6,
    name: 'Orphaned Application Write (Master Gate Bypass)',
    actor: { uid: 'uid_no_profile', email: 'orphan@example.com', email_verified: true },
    operation: 'create',
    path: '/users/uid_no_profile/applications/app_1',
    payload: {
      ownerId: 'uid_no_profile',
      jobId: 'job_123',
      title: 'Grad SWE',
      company: 'Monzo',
      status: 'Saved',
      createdAt: '__SERVER_TIME__',
      updatedAt: '__SERVER_TIME__'
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 7,
    name: 'ID Poisoning Attack',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'create',
    path: '/users/uid_attacker/applications/bad$$$id_with_invalid_chars',
    payload: {
      ownerId: 'uid_attacker',
      jobId: 'job_123',
      title: 'Grad SWE',
      company: 'Monzo',
      status: 'Saved',
      createdAt: '__SERVER_TIME__',
      updatedAt: '__SERVER_TIME__'
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 8,
    name: 'Invalid Enum Value Poisoning on Update',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'update',
    path: '/users/uid_attacker/applications/app_1',
    payload: { status: 'HiredImmediately', updatedAt: '__SERVER_TIME__' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 9,
    name: 'Client-Forged Timestamp',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'create',
    path: '/users/uid_attacker',
    payload: {
      ownerId: 'uid_attacker',
      fullName: 'Attacker',
      email: 'attacker@example.com',
      visaStatus: 'UK Graduate Route Visa',
      skills: ['Python'],
      education: [],
      experience: [],
      projects: [],
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z'
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 10,
    name: 'Immutable Field Tampering on Update',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'update',
    path: '/users/uid_attacker/applications/app_1',
    payload: { ownerId: 'uid_victim', updatedAt: '__SERVER_TIME__' },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 11,
    name: 'Denial-of-Wallet Oversized Skills Array',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'update',
    path: '/users/uid_attacker',
    payload: {
      skills: Array.from({ length: 65 }, (_, i) => `Skill_${i}`),
      updatedAt: '__SERVER_TIME__'
    },
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 12,
    name: 'Cross-User Application List Query',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'list',
    path: '/users/uid_victim/applications',
    expected: 'PERMISSION_DENIED'
  },
  {
    id: 13,
    name: 'Non-Admin Analytics Summary Access',
    actor: { uid: 'uid_attacker', email: 'attacker@example.com', email_verified: true },
    operation: 'get',
    path: '/adminAnalytics/overview',
    expected: 'PERMISSION_DENIED'
  }
];
