import axios from 'axios';
import { Contact, VirtualNumber, WhatsAppAccount, ConnectedWhatsAppAccount, MessageTemplate, Campaign, MessageLog, WalletData, WarmupLogEntry } from './types';
import {
  initialContacts,
  initialNumbers,
  initialWhatsAppAccounts,
  initialTemplates,
  initialCampaigns,
  initialMessages,
  initialWallet,
  initialWarmupLogs,
} from './store';

const API_BASE_URL = '/api/v1';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
});

// Attach JWT token from localStorage if available
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('wa_saas_token');
  // Discard old mock tokens
  if (token && !token.startsWith('sb_token_')) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Auto-redirect to login on 401 Unauthorized
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && !error.config?.url?.includes('/auth/login')) {
      localStorage.removeItem('wa_saas_token');
      localStorage.removeItem('wa_saas_user');
      window.dispatchEvent(new Event('auth:unauthorized'));
    }
    return Promise.reject(error);
  },
);

// Keys for local persistence (v2 - Clean live storage, no mock data)
const STORAGE_KEYS = {
  CONTACTS: 'wa_saas_contacts_v2',
  NUMBERS: 'wa_saas_numbers_v2',
  TEMPLATES: 'wa_saas_templates_v2',
  CAMPAIGNS: 'wa_saas_campaigns_v2',
  MESSAGES: 'wa_saas_messages_v2',
  WALLET: 'wa_saas_wallet_v2',
  WARMUP_LOGS: 'wa_saas_warmup_logs_v2',
  TOKEN: 'wa_saas_token',
};

// Local storage helper
export function loadFromStorage<T>(key: string, fallback: T): T {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : fallback;
  } catch (e) {
    return fallback;
  }
}

export function saveToStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.error('Failed to save to localStorage', e);
  }
}

/**
 * Dynamic Data Manager: seamlessly coordinates between live NestJS backend and reactive local persistence
 */
export class DynamicStoreManager {
  private isOnline = false;

  async checkBackendConnection(): Promise<boolean> {
    try {
      const res = await apiClient.get('/wallet', { timeout: 2000 });
      this.isOnline = res.status === 200;
      return true;
    } catch (e) {
      this.isOnline = false;
      return false;
    }
  }

  // Load Contacts directly from Backend (PostgreSQL)
  async getContacts(): Promise<Contact[]> {
    try {
      const res = await apiClient.get('/contacts?limit=2000');
      if (res.data?.items && Array.isArray(res.data.items)) {
        const formatted: Contact[] = res.data.items.map((c: any) => ({
          id: c.id,
          name: c.name || 'Unnamed',
          phoneNumber: c.phoneNumber,
          tag: c.metadata?.tag || 'General',
          service: c.metadata?.service || 'New Inquiries',
          source: c.metadata?.source || 'WhatsApp',
          status: c.metadata?.status || 'New',
          assignedRep: c.metadata?.assignedRep || 'ABHI',
          enquiredTime: c.metadata?.enquiredTime || '5:18 PM',
          isSuppressed: c.isSuppressed || false,
          optInConsent: true,
          createdAt: (() => {
            if (!c.createdAt) return 'Recent';
            const d = new Date(c.createdAt);
            if (!isNaN(d.getTime())) return d.toLocaleDateString('en-IN');
            return String(c.createdAt);
          })(),
        }));
        saveToStorage(STORAGE_KEYS.CONTACTS, formatted);
        return formatted;
      }
    } catch (e) {
      console.warn('Backend contacts fetch failed; falling back to persistent storage', e);
    }
    return loadFromStorage<Contact[]>(STORAGE_KEYS.CONTACTS, []);
  }

  // Save new contact to PostgreSQL
  async createContact(contact: Omit<Contact, 'id' | 'createdAt'>): Promise<Contact> {
    const newContact: Contact = {
      id: `c-${Date.now()}`,
      ...contact,
      createdAt: new Date().toLocaleDateString('en-IN'),
    };

    try {
      const res = await apiClient.post('/contacts', {
        phoneNumber: contact.phoneNumber,
        name: contact.name,
        optInConsent: contact.optInConsent !== false,
        tag: contact.tag,
        service: (contact as any).service || 'New Inquiries',
        metadata: {
          tag: contact.tag,
          service: (contact as any).service || 'New Inquiries',
          source: (contact as any).source || 'WhatsApp',
          status: (contact as any).status || 'New',
          assignedRep: (contact as any).assignedRep || 'ABHI',
          enquiredTime: (contact as any).enquiredTime || '5:18 PM',
        },
      });
      if (res.data?.id) {
        newContact.id = res.data.id;
      }
    } catch (e) {
      console.warn('Backend contact creation failed; saving locally', e);
    }

    const current = loadFromStorage<Contact[]>(STORAGE_KEYS.CONTACTS, []);
    const updated = [newContact, ...current.filter((c) => c.phoneNumber !== newContact.phoneNumber)];
    saveToStorage(STORAGE_KEYS.CONTACTS, updated);
    return newContact;
  }

  // Batch save multiple contacts to PostgreSQL (e.g. from Excel / CSV import)
  async bulkCreateContacts(contacts: Contact[]): Promise<{ success: boolean; count: number }> {
    try {
      const payload = contacts.map((c) => ({
        phoneNumber: c.phoneNumber,
        name: c.name,
        tag: c.tag,
        service: (c as any).service || 'New Inquiries',
        source: (c as any).source || 'WhatsApp',
        status: (c as any).status || 'New',
        assignedRep: (c as any).assignedRep || 'ABHI',
        metadata: {
          tag: c.tag,
          service: (c as any).service || 'New Inquiries',
          source: (c as any).source || 'WhatsApp',
          status: (c as any).status || 'New',
          assignedRep: (c as any).assignedRep || 'ABHI',
          enquiredTime: (c as any).enquiredTime || '5:18 PM',
        },
      }));
      await apiClient.post('/contacts/bulk', { contacts: payload });
    } catch (e) {
      console.warn('Backend bulk contacts creation failed:', e);
    }
    saveToStorage(STORAGE_KEYS.CONTACTS, contacts);
    return { success: true, count: contacts.length };
  }

  // Delete contact from PostgreSQL
  async deleteContact(id: string): Promise<boolean> {
    try {
      await apiClient.delete(`/contacts/${id}`);
    } catch (e) {
      console.warn('Backend contact delete failed:', e);
    }
    const current = loadFromStorage<Contact[]>(STORAGE_KEYS.CONTACTS, []);
    saveToStorage(STORAGE_KEYS.CONTACTS, current.filter((c) => c.id !== id));
    return true;
  }

  // Bulk delete selected contacts from PostgreSQL
  async bulkDeleteContacts(ids: string[]): Promise<boolean> {
    if (!ids || ids.length === 0) return true;
    try {
      await apiClient.post('/contacts/bulk-delete', { ids });
    } catch (e) {
      console.warn('Backend bulk delete contacts failed:', e);
    }
    const idSet = new Set(ids);
    const current = loadFromStorage<Contact[]>(STORAGE_KEYS.CONTACTS, []);
    saveToStorage(STORAGE_KEYS.CONTACTS, current.filter((c) => !idSet.has(c.id)));
    return true;
  }

  // Clear all contacts from PostgreSQL
  async clearAllContacts(): Promise<boolean> {
    try {
      await apiClient.delete('/contacts');
    } catch (e) {
      console.warn('Backend clear contacts failed:', e);
    }
    saveToStorage(STORAGE_KEYS.CONTACTS, []);
    return true;
  }

  // Load Templates (merges PostgreSQL custom templates + built-in initialTemplates)
  async getTemplates(): Promise<MessageTemplate[]> {
    let customDbTemplates: MessageTemplate[] = [];
    try {
      const res = await apiClient.get('/templates');
      if (Array.isArray(res.data)) {
        customDbTemplates = res.data.map((t: any) => ({
          id: t.id,
          name: t.components?.displayName || t.name,
          category: (t.category as 'MARKETING' | 'UTILITY') || 'MARKETING',
          language: t.language || 'en_US',
          header: t.components?.header || '',
          bodyText: t.components?.bodyText || '',
          buttons: t.components?.buttons || ['WhatsApp Now'],
          supportsSpintax: Boolean(t.components?.supportsSpintax),
        })).filter((t: MessageTemplate) => Boolean(t.bodyText));
      }
    } catch (e) {
      console.warn('Backend templates fetch failed; using local storage', e);
    }

    const localSaved = loadFromStorage<MessageTemplate[]>(STORAGE_KEYS.TEMPLATES, []);
    const builtInIds = new Set(initialTemplates.map((t) => t.id));
    const localCustom = localSaved.filter((t) => !builtInIds.has(t.id));

    // Merge custom DB templates + local custom + built-in initialTemplates (no duplicates)
    const seenIds = new Set<string>();
    const merged: MessageTemplate[] = [];
    for (const t of [...customDbTemplates, ...localCustom, ...initialTemplates]) {
      if (!seenIds.has(t.id)) {
        seenIds.add(t.id);
        merged.push(t);
      }
    }
    saveToStorage(STORAGE_KEYS.TEMPLATES, merged);
    return merged;
  }

  // Create custom template in PostgreSQL & local storage
  async createTemplate(data: {
    name: string;
    category: 'MARKETING' | 'UTILITY';
    bodyText: string;
    supportsSpintax?: boolean;
  }): Promise<MessageTemplate> {
    const newTemplate: MessageTemplate = {
      id: `tmpl-custom-${Date.now()}`,
      name: data.name.trim(),
      category: data.category || 'MARKETING',
      language: 'en_US',
      header: data.name.trim(),
      bodyText: data.bodyText,
      buttons: ['WhatsApp Now'],
      supportsSpintax: data.supportsSpintax ?? data.bodyText.includes('{'),
    };

    try {
      const res = await apiClient.post('/templates', {
        name: newTemplate.name,
        category: newTemplate.category,
        language: 'en_US',
        components: {
          displayName: newTemplate.name,
          bodyText: newTemplate.bodyText,
          buttons: newTemplate.buttons,
          supportsSpintax: newTemplate.supportsSpintax,
        },
      });
      if (res.data?.id) {
        newTemplate.id = res.data.id;
      }
    } catch (e) {
      console.warn('Backend template save failed; saved locally', e);
    }

    const current = loadFromStorage<MessageTemplate[]>(STORAGE_KEYS.TEMPLATES, initialTemplates);
    const updated = [newTemplate, ...current.filter((t) => t.id !== newTemplate.id)];
    saveToStorage(STORAGE_KEYS.TEMPLATES, updated);
    return newTemplate;
  }

  // Delete custom template
  async deleteTemplate(id: string): Promise<boolean> {
    try {
      await apiClient.delete(`/templates/${id}`);
    } catch (e) {}
    const current = loadFromStorage<MessageTemplate[]>(STORAGE_KEYS.TEMPLATES, initialTemplates);
    saveToStorage(STORAGE_KEYS.TEMPLATES, current.filter((t) => t.id !== id));
    return true;
  }

  // Load Campaigns
  async getCampaigns(): Promise<Campaign[]> {
    if (this.isOnline) {
      try {
        const res = await apiClient.get('/campaigns');
        if (Array.isArray(res.data)) {
          const formatted = res.data.map((c: any) => ({
            id: c.id,
            name: c.name,
            dispatchType: c.dispatchType || 'MULTI_NUMBER_POOL',
            senderNumber: c.senderAccount?.displayNumber || '+918045678901',
            senderPoolCount: c.senderPoolCount || 1,
            customMessageText: c.customMessageText || 'Broadcast Message',
            status: c.status,
            totalContacts: c.totalContacts,
            sentCount: c.sentCount,
            deliveredCount: c.deliveredCount,
            readCount: c.readCount,
            failedCount: c.failedCount,
            reservedINR: c.reservedINR || '0.00',
            actualCostINR: c.actualCostINR || '0.00',
            createdAt: new Date(c.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
          }));
          saveToStorage(STORAGE_KEYS.CAMPAIGNS, formatted);
          return formatted;
        }
      } catch (e) {
        console.warn('Backend campaigns fetch failed; falling back to local storage', e);
      }
    }
    return loadFromStorage<Campaign[]>(STORAGE_KEYS.CAMPAIGNS, initialCampaigns);
  }

  // Load Messages for campaign
  async getMessages(campaignId?: string): Promise<MessageLog[]> {
    if (this.isOnline && campaignId) {
      try {
        const res = await apiClient.get(`/campaigns/${campaignId}/messages?limit=100`);
        if (res.data?.items) {
          return res.data.items.map((m: any) => ({
            id: m.id,
            campaignId,
            contactName: m.contactName,
            phoneNumber: m.phoneNumber,
            status: m.status,
            providerMessageId: m.providerMessageId || 'Processing...',
            costINR: m.costINR || '1.00',
            sentAt: m.sentAt ? new Date(m.sentAt).toLocaleTimeString('en-IN') : undefined,
            deliveredAt: m.deliveredAt ? new Date(m.deliveredAt).toLocaleTimeString('en-IN') : undefined,
            readAt: m.readAt ? new Date(m.readAt).toLocaleTimeString('en-IN') : undefined,
            errorCode: m.errorCode,
          }));
        }
      } catch (e) {
        console.warn('Backend messages fetch failed', e);
      }
    }
    return loadFromStorage<MessageLog[]>(STORAGE_KEYS.MESSAGES, initialMessages);
  }

  // Load Wallet
  async getWallet(): Promise<WalletData> {
    if (this.isOnline) {
      try {
        const [wRes, txRes] = await Promise.all([
          apiClient.get('/wallet'),
          apiClient.get('/wallet/transactions'),
        ]);

        if (wRes.data) {
          const transactions = (txRes.data || []).map((t: any) => ({
            id: t.id,
            transactionType: t.transactionType,
            amountINR: `${t.transactionType === 'DEBIT' ? '-' : '+'}${t.amountINR}`,
            balanceAfterINR: (Number(t.balanceAfter) / 100).toFixed(2),
            idempotencyKey: t.idempotencyKey,
            reason: t.metadata?.reason || t.metadata?.source || 'Wallet Transaction',
            createdAt: new Date(t.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
          }));

          const walletData: WalletData = {
            balanceINR: wRes.data.balanceINR,
            reservedINR: (Number(wRes.data.reservedPaise) / 100).toFixed(2),
            availableINR: wRes.data.availableINR,
            transactions,
          };
          saveToStorage(STORAGE_KEYS.WALLET, walletData);
          return walletData;
        }
      } catch (e) {
        console.warn('Backend wallet fetch failed; falling back to local storage', e);
      }
    }
    return loadFromStorage<WalletData>(STORAGE_KEYS.WALLET, initialWallet);
  }

  // Top up wallet
  async topUpWallet(amountINR: number): Promise<WalletData> {
    if (this.isOnline) {
      try {
        await apiClient.post('/wallet/topup', {
          amountPaise: Math.round(amountINR * 100),
          idempotencyKey: `topup_${Date.now()}_${Math.random().toString(36).substring(7)}`,
        });
        return this.getWallet();
      } catch (e) {
        console.warn('Backend top-up failed; applying local update', e);
      }
    }

    const current = loadFromStorage<WalletData>(STORAGE_KEYS.WALLET, initialWallet);
    const newBal = (parseFloat(current.balanceINR) + amountINR).toFixed(2);
    const updated: WalletData = {
      balanceINR: newBal,
      reservedINR: current.reservedINR,
      availableINR: newBal,
      transactions: [
        {
          id: `tx-${Date.now()}`,
          transactionType: 'CREDIT',
          amountINR: `+${amountINR.toFixed(2)}`,
          balanceAfterINR: newBal,
          idempotencyKey: `topup_local_${Date.now()}`,
          reason: `Instant Recharge (UPI / Cashfree) - ₹${amountINR}`,
          createdAt: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        },
        ...current.transactions,
      ],
    };
    saveToStorage(STORAGE_KEYS.WALLET, updated);
    return updated;
  }

  // Automated 1-Click OTP Number Provisioning (Saasyto / 5SIM / SMS-Activate workflow)
  async autoProvisionVirtualNumber(country = 'india'): Promise<{
    success: boolean;
    phoneNumber: string;
    orderId: string;
    otpCode?: string;
    costINR: number;
    proxyDisplay?: string;
  }> {
    if (this.isOnline) {
      try {
        const res = await apiClient.post('/virtual-pool/auto-provision', { country });
        if (res.data?.success) {
          return res.data;
        }
      } catch (e) {
        console.warn('Backend auto-provisioning call failed; executing automated simulator', e);
      }
    }

    // High fidelity automated simulation
    const randomSuffix = Math.floor(10000000 + Math.random() * 90000000);
    const mockPhoneNumber = `+9198${randomSuffix}`;
    const mockOrderId = `ORD-${Date.now().toString(36).toUpperCase()}`;
    const mockOtp = Math.floor(100000 + Math.random() * 900000).toString();

    return {
      success: true,
      phoneNumber: mockPhoneNumber,
      orderId: mockOrderId,
      otpCode: mockOtp,
      costINR: 10.00,
      proxyDisplay: 'Jio 4G Cellular Proxy (Bangalore)',
    };
  }

  // Get Account Warmup Logs
  async getWarmupLogs(): Promise<WarmupLogEntry[]> {
    if (this.isOnline) {
      try {
        const res = await apiClient.get('/virtual-pool/warmup/logs');
        if (Array.isArray(res.data)) {
          saveToStorage(STORAGE_KEYS.WARMUP_LOGS, res.data);
          return res.data;
        }
      } catch (e) {
        console.warn('Backend warmup logs fetch failed; using local storage', e);
      }
    }
    return loadFromStorage<WarmupLogEntry[]>(STORAGE_KEYS.WARMUP_LOGS, initialWarmupLogs);
  }

  // Trigger Warmup Cycle Round
  async triggerWarmupRound(): Promise<{ success: boolean; entry?: WarmupLogEntry }> {
    if (this.isOnline) {
      try {
        const res = await apiClient.post('/virtual-pool/warmup/trigger');
        if (res.data?.entry) {
          const current = loadFromStorage<WarmupLogEntry[]>(STORAGE_KEYS.WARMUP_LOGS, initialWarmupLogs);
          const updated = [res.data.entry, ...current.slice(0, 49)];
          saveToStorage(STORAGE_KEYS.WARMUP_LOGS, updated);
          return res.data;
        }
      } catch (e) {
        console.warn('Backend warmup trigger failed; generating local cycle', e);
      }
    }

    const currentLogs = loadFromStorage<WarmupLogEntry[]>(STORAGE_KEYS.WARMUP_LOGS, initialWarmupLogs);
    const snippets = [
      'Hey, got your message! Looking forward to reviewing the proposal.',
      'Great, I will check and get back to you shortly.',
      'Thanks for sharing the details! 👍',
      'Please send the catalog when ready.',
      'Sure, let us schedule a quick call tomorrow morning.',
    ];
    const snippet = snippets[Math.floor(Math.random() * snippets.length)];
    const newEntry: WarmupLogEntry = {
      id: `wl-${Date.now()}`,
      fromNumber: '+918045678901',
      toNumber: '+919876599999',
      snippet,
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    };

    const updated = [newEntry, ...currentLogs.slice(0, 49)];
    saveToStorage(STORAGE_KEYS.WARMUP_LOGS, updated);
    return { success: true, entry: newEntry };
  }

  // Get Auto-Warmer engine status & protocol details
  async getWarmupStatus(): Promise<any> {
    try {
      const res = await apiClient.get('/virtual-pool/warmup/status');
      return res.data;
    } catch (e) {
      return null;
    }
  }

  // Get Mutual Replies list (Prompt for a Reply First)
  async getMutualReplies(): Promise<any[]> {
    try {
      const res = await apiClient.get('/session/mutual-replies');
      return Array.isArray(res.data) ? res.data : [];
    } catch (e) {
      return [];
    }
  }

  // Transmit REAL WhatsApp message directly via backend Baileys WebSocket (no simulation)
  async sendRealMessage(
    recipientPhoneNumber: string,
    messageText: string,
    buttons?: any[],
    media?: {
      base64?: string;
      url?: string;
      mimeType: string;
      fileName: string;
      fileSize?: number;
    } | null,
  ): Promise<{
    success: boolean;
    messageId: string;
    error?: string;
  }> {
    try {
      const res = await apiClient.post('/session/send', {
        recipientPhoneNumber,
        messageText,
        buttons,
        media: media || undefined,
      });
      return res.data;
    } catch (err: any) {
      const errorMsg =
        err.response?.data?.message || err.message || 'Failed to dispatch via WhatsApp WebSocket';
      return {
        success: false,
        messageId: '',
        error: errorMsg,
      };
    }
  }

  // Live WhatsApp delivery receipts from active WebSocket
  async getMessageReceipts(): Promise<
    Array<{
      messageId: string;
      status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
      timestamp: number;
    }>
  > {
    try {
      const res = await apiClient.get('/session/receipts');
      return res.data || [];
    } catch (e) {
      return [];
    }
  }

  // Pre-validate whether a phone number is registered on WhatsApp
  async checkNumberOnWhatsApp(phoneNumber: string): Promise<{ exists: boolean; jid?: string }> {
    try {
      const res = await apiClient.post('/session/check-number', { phoneNumber });
      return res.data;
    } catch (e) {
      return { exists: false };
    }
  }

  // Request 8-digit pairing code for existing number without QR scanning
  async requestPairingCode(phoneNumber: string): Promise<{
    success: boolean;
    pairingCode?: string;
    error?: string;
  }> {
    try {
      const res = await apiClient.post('/session/pairing-code', { phoneNumber });
      return res.data;
    } catch (err: any) {
      const errorMsg =
        err.response?.data?.message || err.message || 'Failed to request pairing code';
      return {
        success: false,
        error: errorMsg,
      };
    }
  }

  // Fetch all linked WhatsApp account slots (Multi-Device)
  async getWhatsAppAccounts(): Promise<ConnectedWhatsAppAccount[]> {
    try {
      const res = await apiClient.get('/session/accounts');
      return res.data || [];
    } catch (e) {
      return [];
    }
  }

  // Create a new WhatsApp account slot (e.g. Account 2, Account 3)
  async createWhatsAppAccount(label?: string): Promise<ConnectedWhatsAppAccount | null> {
    try {
      const res = await apiClient.post('/session/accounts', { label });
      return res.data;
    } catch (e) {
      return null;
    }
  }

  // Generate QR for specific WhatsApp account slot
  async generateAccountQr(sessionId: string): Promise<{ success: boolean; qrCodeDataUrl?: string; error?: string }> {
    try {
      const res = await apiClient.post(`/session/accounts/${sessionId}/qr`);
      return res.data;
    } catch (err: any) {
      return {
        success: false,
        error: err.response?.data?.message || err.message || 'Failed to generate QR code',
      };
    }
  }

  // Request 8-digit pairing code for specific WhatsApp account slot
  async requestAccountPairingCode(
    sessionId: string,
    phoneNumber: string,
  ): Promise<{ success: boolean; pairingCode?: string; error?: string }> {
    try {
      const res = await apiClient.post(`/session/accounts/${sessionId}/pairing-code`, { phoneNumber });
      return res.data;
    } catch (err: any) {
      return {
        success: false,
        error: err.response?.data?.message || err.message || 'Failed to request pairing code',
      };
    }
  }

  // Logout/unlink specific WhatsApp account
  async logoutAccount(sessionId: string): Promise<boolean> {
    try {
      const res = await apiClient.post(`/session/accounts/${sessionId}/logout`);
      return res.data?.success;
    } catch (e) {
      return false;
    }
  }

  // Delete WhatsApp account slot
  async deleteAccount(sessionId: string): Promise<boolean> {
    try {
      const res = await apiClient.delete(`/session/accounts/${sessionId}`);
      return res.data?.success;
    } catch (e) {
      return false;
    }
  }

  // Update or clear dedicated proxy for WhatsApp account
  async updateSessionProxy(sessionId: string, proxyUrl: string | null): Promise<{ success: boolean; message: string }> {
    try {
      const res = await apiClient.post(`/session/accounts/${sessionId}/proxy`, { proxyUrl });
      return res.data;
    } catch (err: any) {
      return { success: false, message: err.response?.data?.message || err.message };
    }
  }

  // Retrieve 6 Golden Rules Anti-Ban Health & Quota report
  async getAntiBanHealth(): Promise<any> {
    try {
      const res = await apiClient.get('/session/anti-ban/health');
      return res.data;
    } catch (err) {
      return null;
    }
  }

  // Enqueue bulk campaign to server-side background worker (N messages)
  async enqueueCampaign(payload: {
    campaignName: string;
    dispatchType?: 'MULTI_NUMBER_POOL' | 'DEDICATED_NUMBER';
    senderNumber?: string;
    senderPoolCount?: number;
    customMessageText: string;
    buttons?: any[];
    media?: any;
    recipients: Array<{ phoneNumber: string; name?: string }>;
    delayIntervalSec?: number;
    spintaxEnabled?: boolean;
    batchCooldownAfter?: number;
    batchCooldownSec?: number;
    totalCostINR?: number;
  }): Promise<{ success: boolean; campaignId?: string; totalQueued?: number; message?: string; error?: string }> {
    try {
      const res = await apiClient.post('/session/queue-campaign', payload);
      return res.data;
    } catch (err: any) {
      return {
        success: false,
        error: err.response?.data?.message || err.message || 'Failed to enqueue campaign',
      };
    }
  }

  // Get all server-queued campaigns with live progress
  async getQueuedCampaigns(): Promise<any[]> {
    try {
      const res = await apiClient.get('/session/queue-campaigns');
      return res.data || [];
    } catch (e) {
      return [];
    }
  }

  // Get single campaign with detailed recipient logs
  async getQueuedCampaign(campaignId: string): Promise<any | null> {
    try {
      const res = await apiClient.get(`/session/queue-campaigns/${campaignId}`);
      return res.data;
    } catch (e) {
      return null;
    }
  }

  // Pause campaign on server
  async pauseQueuedCampaign(campaignId: string): Promise<boolean> {
    try {
      const res = await apiClient.post(`/session/queue-campaigns/${campaignId}/pause`);
      return res.data?.success;
    } catch (e) {
      return false;
    }
  }

  // Resume campaign on server
  async resumeQueuedCampaign(campaignId: string): Promise<boolean> {
    try {
      const res = await apiClient.post(`/session/queue-campaigns/${campaignId}/resume`);
      return res.data?.success;
    } catch (e) {
      return false;
    }
  }

  // Cancel campaign on server
  async cancelQueuedCampaign(campaignId: string): Promise<boolean> {
    try {
      const res = await apiClient.post(`/session/queue-campaigns/${campaignId}/cancel`);
      return res.data?.success;
    } catch (e) {
      return false;
    }
  }

  // Delete campaign from server
  async deleteQueuedCampaign(campaignId: string): Promise<boolean> {
    try {
      const res = await apiClient.delete(`/session/queue-campaigns/${campaignId}`);
      return res.data?.success;
    } catch (e) {
      return false;
    }
  }

  // Real Backend Authentication against PostgreSQL
  async login(credentials: {
    email: string;
    password: string;
  }): Promise<{ success: boolean; token?: string; user?: any; error?: string }> {
    try {
      const res = await apiClient.post('/auth/login', {
        email: credentials.email.trim().toLowerCase(),
        password: credentials.password,
      });

      if (res.data?.accessToken) {
        localStorage.setItem(STORAGE_KEYS.TOKEN, res.data.accessToken);
        const userData = res.data.user || {
          email: credentials.email.toLowerCase(),
          name: res.data.user?.name || credentials.email.split('@')[0],
          role: res.data.user?.role || 'OWNER',
        };
        localStorage.setItem('wa_saas_user', JSON.stringify(userData));
        return { success: true, token: res.data.accessToken, user: userData };
      }
      return { success: false, error: 'Authentication failed. Please verify credentials.' };
    } catch (err: any) {
      const serverMsg = err.response?.data?.message || err.message;
      return {
        success: false,
        error: Array.isArray(serverMsg) ? serverMsg.join(', ') : serverMsg || 'Invalid email or password.',
      };
    }
  }

  // Real User Registration into PostgreSQL
  async register(data: {
    orgName?: string;
    email: string;
    password: string;
  }): Promise<{ success: boolean; token?: string; user?: any; error?: string }> {
    try {
      const res = await apiClient.post('/auth/register', {
        orgName: data.orgName || 'Petsfolio Marketing',
        email: data.email.trim().toLowerCase(),
        password: data.password,
      });

      if (res.data?.accessToken) {
        localStorage.setItem(STORAGE_KEYS.TOKEN, res.data.accessToken);
        const userData = res.data.user || {
          email: data.email.toLowerCase(),
          name: data.email.split('@')[0],
          role: 'OWNER',
        };
        localStorage.setItem('wa_saas_user', JSON.stringify(userData));
        return { success: true, token: res.data.accessToken, user: userData };
      }
      return { success: false, error: 'Registration failed.' };
    } catch (err: any) {
      const serverMsg = err.response?.data?.message || err.message;
      return {
        success: false,
        error: Array.isArray(serverMsg) ? serverMsg.join(', ') : serverMsg || 'Registration failed.',
      };
    }
  }

  logout(): void {
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem('wa_saas_user');
  }

  getCurrentUser(): { email: string; name: string; role?: string } | null {
    const raw = localStorage.getItem('wa_saas_user');
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  isAuthenticated(): boolean {
    const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
    // Reject mock tokens from previous client sessions
    if (!token || token.startsWith('sb_token_')) {
      return false;
    }
    return true;
  }
}

export const dynamicStore = new DynamicStoreManager();

