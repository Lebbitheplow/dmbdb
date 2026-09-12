import axios from "axios";

export const diskovarrRepository = () => ({
  async getStatus() {
    const { data } = await axios.get('/api/diskovarr/status')
    return data
  },
  async getLastSync() {
    const { data } = await axios.get('/api/diskovarr/sync')
    return data
  },
  async runSync() {
    const { data } = await axios.post('/api/diskovarr/sync')
    return data
  },
  async testConnection({ url, api_key = '', admin_password = '' }) {
    const { data } = await axios.post('/api/diskovarr/test', { url, api_key, admin_password })
    return data
  },
})
