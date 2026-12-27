import axios from 'axios';

export const getApiBaseUrl = () => {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window !== 'undefined' && !window.location.hostname.includes('localhost') && !window.location.hostname.includes('127.0.0.1')) {
    return 'https://e-student-election-system.onrender.com/api';
  }
  if (process.env.NODE_ENV === 'production') {
    return 'https://e-student-election-system.onrender.com/api';
  }
  return 'http://localhost:5000/api';
};

export const API_BASE_URL = getApiBaseUrl();
export const SERVER_BASE_URL = API_BASE_URL.replace(/\/api\/?$/, '');

export const resolveMediaUrl = (url) => {
  if (!url || typeof url !== 'string') return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }
  const base = getApiBaseUrl().replace(/\/api\/?$/, '');
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
};

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Interceptor to attach JWT bearer token and enforce correct baseURL automatically
api.interceptors.request.use(
  (config) => {
    config.baseURL = getApiBaseUrl();
    if (typeof window !== 'undefined') {
      const token = localStorage.getItem('token');
      if (token) {
        config.headers.Authorization = `Bearer ${token}`;
      }
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Interceptor to handle session timeout (401)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      if (typeof window !== 'undefined') {
        const token = localStorage.getItem('token');
        const isAuthReq = error.config?.url?.includes('/auth/');
        const isPublicReq = error.config?.url?.includes('/system/settings') || error.config?.url?.includes('/universities');

        // Only redirect if user was logged in with a token, and it's not a public request or login attempt
        if (token && !isAuthReq && !isPublicReq && !window.location.pathname.includes('/session-expired') && window.location.pathname !== '/') {
          localStorage.removeItem('token');
          localStorage.removeItem('user');
          window.location.href = '/session-expired';
        }
      }
    }
    return Promise.reject(error);
  }
);

// API Helper Methods
export const authAPI = {
  unifiedLogin: (data) => api.post('/auth/login', data),
  studentLogin: (data) => api.post('/auth/student/login', data),
  adminLogin: (data) => api.post('/auth/admin/login', data),
  superadminLogin: (data) => api.post('/auth/superadmin/login', data),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
  resetPassword: (data) => api.post('/auth/reset-password', data),
};

export const studentAPI = {
  verifyEligibility: (data) => api.post('/students/verify-eligibility', data),
  sendOtp: (data) => api.post('/students/send-otp', data),
  verifyOtp: (data) => api.post('/students/verify-otp', data),
  register: (data) => api.post('/students/register', data),
  getProfile: () => api.get('/students/profile'),
};

export const universityAPI = {
  getAll: () => api.get('/universities'),
  getById: (id) => api.get(`/universities/${id}`),
  create: (data) =>
    data instanceof FormData
      ? api.post('/universities', data, { headers: { 'Content-Type': undefined } })
      : api.post('/universities', data),
  update: (id, data) =>
    data instanceof FormData
      ? api.put(`/universities/${id}`, data, { headers: { 'Content-Type': undefined } })
      : api.put(`/universities/${id}`, data),
  delete: (id) => api.delete(`/universities/${id}`),
};

export const academicAPI = {
  getPublicSettings: () => api.get('/academic-structure/public-settings'),
  getAllDepartments: () => api.get('/academic-structure/departments'),
  getAllPrograms: () => api.get('/academic-structure/programs'),
  getFaculties: (uniId) => api.get(`/academic-structure/university/${uniId}/faculties`),
  getDepartments: (facId) => api.get(`/academic-structure/faculty/${facId}/departments`),
  getPrograms: (deptId) => api.get(`/academic-structure/department/${deptId}/programs`),
  getHierarchy: (uniId) => api.get(`/academic-structure/hierarchy/${uniId}`),
  createFaculty: (data) => api.post('/academic-structure/faculties', data),
  updateFaculty: (id, data) => api.put(`/academic-structure/faculties/${id}`, data),
  deleteFaculty: (id) => api.delete(`/academic-structure/faculties/${id}`),
  createDepartment: (data) => api.post('/academic-structure/departments', data),
  updateDepartment: (id, data) => api.put(`/academic-structure/departments/${id}`, data),
  deleteDepartment: (id) => api.delete(`/academic-structure/departments/${id}`),
  createProgram: (data) => api.post('/academic-structure/programs', data),
  updateProgram: (id, data) => api.put(`/academic-structure/programs/${id}`, data),
  deleteProgram: (id) => api.delete(`/academic-structure/programs/${id}`),
};

export const academicStructureAPI = academicAPI;

export const candidateAPI = {
  getAll: (params) => api.get('/candidates', { params }),
  getByElection: (electionId, status) => api.get(`/candidates/election/${electionId}`, { params: { status } }),
  getMyNomination: () => api.get('/candidates/my-nomination'),
  convertToVoter: () => api.post('/candidates/convert-to-voter'),
  nominate: (formData) =>
    api.post('/candidates', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  updateDetails: (candidateId, formData) =>
    api.put(`/candidates/${candidateId}/details`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  updateStatus: (candidateId, status, rejection_reason) =>
    api.put(`/candidates/${candidateId}/status`, { status, rejection_reason }),
  delete: (candidateId) => api.delete(`/candidates/${candidateId}`),
};

export const electionAPI = {
  getAll: (params) => api.get('/elections', { params }),
  getById: (id) => api.get(`/elections/${id}`),
  getLiveTurnout: (electionId) =>
    api.get('/elections/live-turnout', { params: electionId ? { election_id: electionId } : {} }),
  create: (data) => api.post('/elections', data),
  updateSchedule: (id, data) => api.put(`/elections/${id}/schedule`, data),
  extendTime: (id, new_voting_end) => api.put(`/elections/${id}/extend`, { new_voting_end }),
  submitResults: (id) => api.put(`/elections/${id}/submit-results`),
  getResults: (id) => api.get(`/elections/${id}/results`),
};

export const voteAPI = {
  getOtpStatus: (electionId) => api.get(`/votes/otp-status/${electionId}`),
  requestOTP: (electionId, options = {}) => api.post('/votes/request-otp', { election_id: electionId, ...options }),
  verifyOTP: (electionId, otpCode) => api.post('/votes/verify-otp', { election_id: electionId, otp_code: otpCode }),
  verifyFace: (electionId, faceDescriptor, verificationToken) =>
    api.post('/votes/verify-face', {
      election_id: electionId,
      face_descriptor: faceDescriptor,
      ...(verificationToken ? { verification_token: verificationToken } : {}),
    }),
  logLockout: (payload) => api.post('/votes/log-lockout', payload),
  getStatus: (electionId) => api.get(`/votes/status/${electionId}`),
  getTally: (electionId) => api.get(`/elections/${electionId}/results`),
  castVote: (payloadOrElectionId, maybeCandidateId) => {
    if (typeof payloadOrElectionId === 'object' && payloadOrElectionId !== null) {
      return api.post('/votes/cast', payloadOrElectionId);
    }
    return api.post('/votes/cast', { election_id: payloadOrElectionId, candidate_id: maybeCandidateId });
  },
};

export const superadminAPI = {
  getDashboard: () => api.get('/superadmin/dashboard'),
  getAdmins: () => api.get('/superadmin/admins'),
  createAdmin: (data) => api.post('/superadmin/admins', data),
  updateAdminStatus: (id, status) => api.put(`/superadmin/admins/${id}/status`, { status }),
  updateAdminPassword: (id, new_password) => api.put(`/superadmin/admins/${id}/password`, { new_password }),
  deleteAdmin: (id) => api.delete(`/superadmin/admins/${id}`),
  getSettings: () => api.get('/superadmin/settings'),
};

export const adminAPI = {
  getDashboard: () => api.get('/admins/dashboard'),
  getStudents: () => api.get('/admins/students'),
  updateStudentStatus: (studentId, status) => api.put(`/admins/students/${studentId}/status`, { status }),
  updateStudentDetails: (studentId, data) => api.put(`/admins/students/${studentId}`, data),
  updateStudentPassword: (studentId, password) => api.put(`/admins/students/${studentId}/password`, { password }),
  deleteStudent: (studentId) => api.delete(`/admins/students/${studentId}`),
};

export default api;
