import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Users,
  Megaphone,
  ArrowLeft,
  Search,
  Crown,
  Loader2,
  Send,
  LayoutDashboard,
  Receipt,
  CalendarClock,
  Globe,
  Plus,
  Trash2,
  Play,
  ExternalLink,
  CheckCircle2,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import {
  auth as firebaseAuth,
  onAuthStateChanged,
  listAdminScraperTargetsFromFirestore,
  saveAdminScraperTargetToFirestore,
  deleteAdminScraperTargetFromFirestore,
  listScrapedVacanciesFromFirestore,
  saveScrapedVacancyToFirestore,
  saveScrapedVacanciesBatchToFirestore,
  deleteScrapedVacancyFromFirestore,
  clearAllScrapedVacanciesFromFirestore,
} from '../lib/firebase';
import { parseApiResponseJson } from '../utils/safeFetchJson';

interface AdminDashboardProps {
  authUser: AuthUser | null;
  onExitAdmin: () => void;
  onOpenAuthModal: () => void;
}

type AdminSection = 'overview' | 'users' | 'ads' | 'payments' | 'scraper';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  authUser,
  onExitAdmin,
  onOpenAuthModal,
}) => {
  const [section, setSection] = useState<AdminSection>('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runningRenewals, setRunningRenewals] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [scraperTargets, setScraperTargets] = useState<any[]>([]);
  const [scrapedVacancies, setScrapedVacancies] = useState<any[]>([]);
  const [scraperStats, setScraperStats] = useState<{
    lastFetchedAt: string | null;
    cachedPostingCount: number;
    deducedPostingCount: number;
    customTargetCount: number;
  }>({
    lastFetchedAt: null,
    cachedPostingCount: 0,
    deducedPostingCount: 0,
    customTargetCount: 0,
  });
  const [runningScrape, setRunningScrape] = useState(false);
  const [addingSite, setAddingSite] = useState(false);
  const [newSiteUrl, setNewSiteUrl] = useState('');
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteSector, setNewSiteSector] = useState<'company' | 'public_sector' | 'institution'>('company');
  const [newSiteProvince, setNewSiteProvince] = useState('National');
  const [newSiteIndustry, setNewSiteIndustry] = useState('Multi-Sector');
  const [scraperSectorFilter, setScraperSectorFilter] = useState<'all' | 'public_sector' | 'institution' | 'company'>('all');
  const [editingScraperTarget, setEditingScraperTarget] = useState<any | null>(null);
  const [editSiteName, setEditSiteName] = useState('');
  const [editSiteUrl, setEditSiteUrl] = useState('');
  const [editSiteSector, setEditSiteSector] = useState<'company' | 'public_sector' | 'institution'>('company');
  const [editSiteProvince, setEditSiteProvince] = useState('National');
  const [editSiteIndustry, setEditSiteIndustry] = useState('Multi-Sector');
  const [savingEditSite, setSavingEditSite] = useState(false);

  const [qualRuns, setQualRuns] = useState<any[]>([]);
  const [qualStats, setQualStats] = useState<{ activeCount: number; inactiveCount: number }>({
    activeCount: 0,
    inactiveCount: 0,
  });
  const [qualSourceUrlsText, setQualSourceUrlsText] = useState(
    'https://regqs.saqa.org.za/\nhttps://allqs.saqa.org.za/\nhttps://www.qcto.org.za/\nhttps://www.dhet.gov.za/'
  );
  const [runningQualSync, setRunningQualSync] = useState(false);

  const handleStartEditScraperSite = (t: any) => {
    setEditingScraperTarget(t);
    setEditSiteName(t.name || '');
    setEditSiteUrl(t.entryUrls?.[0] || t.baseUrl || '');
    setEditSiteSector(t.sector || 'company');
    setEditSiteProvince(t.defaultProvince || 'National');
    setEditSiteIndustry(t.industry || 'Multi-Sector');
  };

  const handleSaveEditedScraperSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingScraperTarget) return;
    setSavingEditSite(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/scraper/targets/${encodeURIComponent(editingScraperTarget.portalId)}`, {
        method: 'PUT',
        headers: getAdminHeaders(true),
        credentials: 'include',
        body: JSON.stringify({
          name: editSiteName.trim() || undefined,
          url: editSiteUrl.trim() || undefined,
          sector: editSiteSector,
          defaultProvince: editSiteProvince,
          industry: editSiteIndustry.trim() || undefined,
        }),
      });
      const data = await parseApiResponseJson(res, 'Could not update scrape site');
      if (data?.target && firebaseAuth.currentUser?.uid) {
        await saveAdminScraperTargetToFirestore(data.target);
      }
      if (Array.isArray(data.targets)) {
        setScraperTargets(data.targets);
      }
      await fetchScraperData();
      setEditingScraperTarget(null);
      setActionNotice(`Updated scraper site "${data?.target?.name || editSiteName}".`);
    } catch (err: any) {
      setError(err?.message || 'Failed to update scraper site.');
    } finally {
      setSavingEditSite(false);
    }
  };

  const [clearingVacancies, setClearingVacancies] = useState(false);
  const [pullingVacanciesFile, setPullingVacanciesFile] = useState(false);
  const [confirmClearVacancies, setConfirmClearVacancies] = useState(false);
  const [deletingVacancyId, setDeletingVacancyId] = useState<string | null>(null);
  const [confirmDeleteVacancyId, setConfirmDeleteVacancyId] = useState<string | null>(null);
  const [editingVacancy, setEditingVacancy] = useState<any | null>(null);
  const [editVacJobTitle, setEditVacJobTitle] = useState('');
  const [editVacCompany, setEditVacCompany] = useState('');
  const [editVacProvince, setEditVacProvince] = useState('');
  const [editVacLocation, setEditVacLocation] = useState('');
  const [editVacIndustry, setEditVacIndustry] = useState('');
  const [editVacClosingDate, setEditVacClosingDate] = useState('');
  const [editVacEducation, setEditVacEducation] = useState('');
  const [editVacDeduction, setEditVacDeduction] = useState('');
  const [editVacSalary, setEditVacSalary] = useState('');
  const [editVacPostingUrl, setEditVacPostingUrl] = useState('');
  const [savingEditVacancy, setSavingEditVacancy] = useState(false);
  const [previewVacancy, setPreviewVacancy] = useState<any | null>(null);

  const handleOpenPreviewVacancy = (v: any) => {
    setPreviewVacancy(v);
    if (
      v?.id &&
      (v.sourceUrl || v.postingUrl) &&
      v.originalTextSource !== 'source_url'
    ) {
      void fetch(`/api/scraper/vacancies/${encodeURIComponent(v.id)}/rescrape-source`, {
        method: 'POST',
        headers: getAdminHeaders(true),
        credentials: 'include',
        body: JSON.stringify({ force: false }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const fresh = data?.vacancy;
          if (!fresh) return;
          setPreviewVacancy((prev: any) => (prev && prev.id === v.id ? fresh : prev));
          setScrapedVacancies((prev) => prev.map((row) => (row.id === v.id ? fresh : row)));
          if (firebaseAuth.currentUser?.uid) {
            void saveScrapedVacancyToFirestore(fresh).catch((err) => {
              console.warn('Firestore vacancy update warning:', err);
            });
          }
        })
        .catch(() => undefined);
    }
  };

  const handleStartEditVacancy = (v: any) => {
    setEditingVacancy(v);
    setEditVacJobTitle(v.jobTitle || '');
    setEditVacCompany(v.departmentOrCompany || '');
    setEditVacProvince(v.province || 'National');
    setEditVacLocation(v.location || '');
    setEditVacIndustry(v.industry || 'General');
    setEditVacClosingDate(v.closingDate || v.analysis?.closing_date || '');
    setEditVacEducation(v.educationRequired || v.minimumQualification || '');
    setEditVacDeduction(v.deductionSummary || '');
    setEditVacSalary(v.salary || v.verifiedSalaryDisplay || v.salaryRange || '');
    setEditVacPostingUrl(v.postingUrl || '');
  };

  const handleSaveEditedVacancy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingVacancy) return;
    setSavingEditVacancy(true);
    setError(null);
    setActionNotice(null);
    const headers: Record<string, string> = {};
    const token =
      typeof window !== 'undefined' ? window.localStorage.getItem('spana_auth_token') : null;
    if (token) headers.Authorization = `Bearer ${token}`;

    try {
      const res = await fetch(`/api/scraper/vacancies/${encodeURIComponent(editingVacancy.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        credentials: 'include',
        body: JSON.stringify({
          jobTitle: editVacJobTitle.trim() || undefined,
          departmentOrCompany: editVacCompany.trim() || undefined,
          province: editVacProvince.trim() || undefined,
          location: editVacLocation.trim() || undefined,
          industry: editVacIndustry.trim() || undefined,
          closingDate: editVacClosingDate.trim(),
          educationRequired: editVacEducation.trim() || undefined,
          minimumQualification: editVacEducation.trim() || undefined,
          deductionSummary: editVacDeduction.trim() || undefined,
          salary: editVacSalary.trim() || undefined,
          salaryRange: editVacSalary.trim() || undefined,
          verifiedSalaryDisplay: editVacSalary.trim() || undefined,
          postingUrl: editVacPostingUrl.trim() || undefined,
        }),
      });
      const data = await parseApiResponseJson(res, 'Could not update vacancy');
      if (data?.vacancy && firebaseAuth.currentUser?.uid) {
        await saveScrapedVacancyToFirestore(data.vacancy);
      }
      setScrapedVacancies((prev) =>
        prev.map((v) => (v.id === editingVacancy.id ? { ...v, ...(data.vacancy || {}) } : v))
      );
      setActionNotice(`Updated vacancy "${data.vacancy?.jobTitle || editVacJobTitle}" in data/vacancies.json${firebaseAuth.currentUser?.uid ? ' and Firestore' : ''}.`);
      setEditingVacancy(null);
    } catch (err: any) {
      setError(err?.message || 'Failed to update vacancy.');
    } finally {
      setSavingEditVacancy(false);
    }
  };

  const handlePullVacanciesFile = async () => {
    setPullingVacanciesFile(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await fetch('/api/scraper/vacancies/pull-file', {
        method: 'POST',
        headers: getAdminHeaders(),
        credentials: 'include',
      });
      const data = await parseApiResponseJson(res, 'Could not pull app vacancies file');
      const pulledList = Array.isArray(data?.vacancies) ? data.vacancies : [];
      setScrapedVacancies(pulledList);
      setScraperStats((prev) => ({
        ...prev,
        lastFetchedAt: data?.updatedAt || prev.lastFetchedAt,
        cachedPostingCount: pulledList.length,
        deducedPostingCount: pulledList.filter((v: any) => Boolean(v?.deducedRequirements)).length,
      }));
      let firestoreNote = '';
      if (pulledList.length > 0 && firebaseAuth.currentUser?.uid) {
        await saveScrapedVacanciesBatchToFirestore(pulledList);
        firestoreNote = ' and synced to Firestore';
      }
      setActionNotice(
        `Pulled ${pulledList.length} vacancy(s) from ${data?.filePath || 'data/vacancies.json'}${firestoreNote}.`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to pull vacancies from app file.');
    } finally {
      setPullingVacanciesFile(false);
    }
  };

  const getAdminHeaders = (withJson = false): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (withJson) headers['Content-Type'] = 'application/json';
    const token =
      typeof window !== 'undefined' ? window.localStorage.getItem('spana_auth_token') : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  };

  const handleDeleteVacancy = async (id: string, title: string) => {
    setConfirmDeleteVacancyId(null);
    setDeletingVacancyId(id);
    setError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/scraper/vacancies/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAdminHeaders(),
        credentials: 'include',
      });
      await parseApiResponseJson(res, 'Could not delete vacancy');
      if (firebaseAuth.currentUser?.uid) {
        await deleteScrapedVacancyFromFirestore(id);
      }
      setScrapedVacancies((prev) => prev.filter((v) => v.id !== id));
      setScraperStats((prev) => ({
        ...prev,
        cachedPostingCount: Math.max(0, prev.cachedPostingCount - 1),
      }));
      setActionNotice(`Deleted vacancy "${title}".`);
    } catch (err: any) {
      setError(err?.message || 'Failed to delete vacancy.');
    } finally {
      setDeletingVacancyId(null);
    }
  };

  const handleClearAllVacancies = async () => {
    setConfirmClearVacancies(false);
    setClearingVacancies(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await fetch('/api/scraper/vacancies', {
        method: 'DELETE',
        headers: getAdminHeaders(),
        credentials: 'include',
      });
      await parseApiResponseJson(res, 'Could not clear vacancies');
      if (firebaseAuth.currentUser?.uid) {
        await clearAllScrapedVacanciesFromFirestore();
      }
      setScrapedVacancies([]);
      setScraperStats((prev) => ({
        ...prev,
        cachedPostingCount: 0,
        deducedPostingCount: 0,
      }));
      await fetchScraperData();
      setActionNotice('Cleared all stored vacancies and deduced qualifications from the dashboard and live site.');
    } catch (err: any) {
      setError(err?.message || 'Failed to clear vacancies.');
    } finally {
      setClearingVacancies(false);
    }
  };

  const isAdminViewer = Boolean(authUser && (authUser.role === 'admin' || authUser.isMasterAdmin));
  const [firebaseAdminUid, setFirebaseAdminUid] = useState<string | null>(
    () => firebaseAuth.currentUser?.uid || null
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(firebaseAuth, (fbUser) => {
      setFirebaseAdminUid(fbUser?.uid || null);
    });
    return unsub;
  }, []);

  const syncFirestoreWithServer = async () => {
    if (!firebaseAuth.currentUser?.uid) return;
    try {
      const [fbTargets, fbVacancies] = await Promise.all([
        listAdminScraperTargetsFromFirestore(),
        listScrapedVacanciesFromFirestore(),
      ]);
      const syncRes = await fetch('/api/scraper/sync-from-firestore', {
        method: 'POST',
        headers: getAdminHeaders(true),
        credentials: 'include',
        body: JSON.stringify({
          targets: fbTargets,
          vacancies: fbVacancies,
        }),
      });
      if (syncRes.ok) {
        const synced = await syncRes.json();
        if (Array.isArray(synced.targets)) {
          setScraperTargets(synced.targets);
        }
        if (Array.isArray(synced.vacancies)) {
          setScrapedVacancies(synced.vacancies);
          setScraperStats((prev) => ({
            ...prev,
            cachedPostingCount: synced.vacancies.length,
            deducedPostingCount: synced.vacancies.filter((v: any) => Boolean(v.deducedRequirements)).length,
            customTargetCount: Array.isArray(synced.targets) ? synced.targets.length : prev.customTargetCount,
          }));
        }
        if (Array.isArray(synced.missingTargetsForFirestore)) {
          for (const mt of synced.missingTargetsForFirestore) {
            await saveAdminScraperTargetToFirestore(mt);
          }
        }
        if (Array.isArray(synced.missingVacanciesForFirestore) && synced.missingVacanciesForFirestore.length > 0) {
          await saveScrapedVacanciesBatchToFirestore(synced.missingVacanciesForFirestore);
        }
      }
    } catch (err: any) {
      console.warn('Firestore admin sync warning:', err?.message || err);
      setError((prev) => prev || (err?.message ? `Firestore sync warning: ${err.message}` : null));
    }
  };

  const fetchScraperData = async () => {
    try {
      const [portalsRes, vacanciesRes] = await Promise.all([
        fetch('/api/scraper/portals', { headers: getAdminHeaders(), credentials: 'include' }),
        fetch('/api/scraper/vacancies', { headers: getAdminHeaders(), credentials: 'include' }),
      ]);
      if (portalsRes.ok) {
        const pData = await portalsRes.json();
        setScraperTargets(Array.isArray(pData.targets) ? pData.targets : []);
        setScraperStats({
          lastFetchedAt: pData.lastFetchedAt || null,
          cachedPostingCount: Number(pData.cachedPostingCount) || 0,
          deducedPostingCount: Number(pData.deducedPostingCount) || 0,
          customTargetCount: Number(pData.customTargetCount) || 0,
        });
      }
      if (vacanciesRes.ok) {
        const vData = await vacanciesRes.json();
        setScrapedVacancies(Array.isArray(vData.vacancies) ? vData.vacancies : []);
      }
      const qualRunsRes = await fetch('/api/admin/qualifications/runs', {
        headers: getAdminHeaders(),
        credentials: 'include',
      });
      if (qualRunsRes.ok) {
        const qData = await qualRunsRes.json();
        setQualRuns(Array.isArray(qData.runs) ? qData.runs : []);
        if (qData.stats) {
          setQualStats({
            activeCount: Number(qData.stats.activeCount) || 0,
            inactiveCount: Number(qData.stats.inactiveCount) || 0,
          });
        }
      }
    } catch {
      // Non-fatal scraper dashboard refresh
    }
  };

  const handleSyncQualificationReference = async () => {
    setRunningQualSync(true);
    setError(null);
    setActionNotice(null);
    try {
      const sourceUrls = qualSourceUrlsText
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => /^https?:\/\//i.test(s));
      const res = await fetch('/api/admin/qualifications/scrape', {
        method: 'POST',
        headers: getAdminHeaders(true),
        credentials: 'include',
        body: JSON.stringify({ sourceUrls: sourceUrls.length > 0 ? sourceUrls : undefined }),
      });
      const data = await parseApiResponseJson(res, 'Could not sync SAQA qualification reference');
      if (data?.stats) {
        setQualStats({
          activeCount: Number(data.stats.activeCount) || 0,
          inactiveCount: Number(data.stats.inactiveCount) || 0,
        });
      }
      await fetchScraperData();
      const run = data?.run || {};
      setActionNotice(
        `SAQA/NQF reference sync ${run.status || 'completed'}: ${run.recordsAdded ?? 0} added, ${run.recordsUpdated ?? 0} updated, ${run.recordsDeactivated ?? 0} marked inactive across ${run.sourceLinksProcessed ?? 0} source link(s).`
      );
    } catch (err: any) {
      setError(err?.message || 'SAQA/NQF qualification reference sync failed.');
    } finally {
      setRunningQualSync(false);
    }
  };

  const fetchOverview = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: getAdminHeaders(),
        credentials: 'include',
      });
      const data = await parseApiResponseJson(res, 'Admin access required');
      setOverview(data);
      await syncFirestoreWithServer();
      await fetchScraperData();
    } catch (err: any) {
      setError(err?.message || 'Unable to load admin workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdminViewer) {
      void fetchOverview();
    } else {
      setLoading(false);
    }
  }, [isAdminViewer, firebaseAdminUid]);

  const handleToggleAdminRole = async (targetUser: any) => {
    const nextRole = targetUser.role === 'admin' ? 'candidate' : 'admin';
    setBusyId(targetUser.uid);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(targetUser.uid)}/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not update role.');
      setOverview((prev: any) => ({
        ...prev,
        users: prev.users.map((u: any) => (u.uid === targetUser.uid ? { ...u, role: nextRole } : u)),
      }));
      setActionNotice(
        `${targetUser.email || targetUser.fullName || targetUser.uid} ${
          nextRole === 'admin' ? 'granted admin access' : 'removed from admin role'
        }.`
      );
    } catch (err: any) {
      setError(err?.message || 'Role update failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAdStatus = async (ad: any) => {
    const nextStatus = ad.status === 'active' ? 'paused' : 'active';
    setBusyId(ad.adId);
    try {
      const res = await fetch(`/api/admin/ads/${encodeURIComponent(ad.adId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not update ad status.');
      setOverview((prev: any) => ({
        ...prev,
        advertisements: prev.advertisements.map((a: any) =>
          a.adId === ad.adId ? { ...a, status: nextStatus } : a
        ),
      }));
    } catch (err: any) {
      setError(err?.message || 'Ad moderation failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunRenewalReminders = async () => {
    setRunningRenewals(true);
    setActionNotice(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/renewals/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Could not run renewal reminder sweep.');
      setOverview((prev: any) =>
        prev
          ? {
              ...prev,
              renewalWatchlist: data.renewalWatchlist || prev.renewalWatchlist,
              paymentSummary: data.paymentSummary || prev.paymentSummary,
            }
          : prev
      );
      const sw = data?.sweep || {};
      setActionNotice(
        `Renewal sweep completed: ${sw.checkedCount ?? 0} plan(s) traced, ${sw.remindersDispatched ?? 0} reminder email(s) sent, ${sw.expiredUpdated ?? 0} expired status updated.`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to run renewal reminder sweep.');
    } finally {
      setRunningRenewals(false);
    }
  };

  const handleAddScraperSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSiteUrl.trim()) return;
    setAddingSite(true);
    setError(null);
    setActionNotice(null);
    try {
      const res = await fetch('/api/scraper/targets', {
        method: 'POST',
        headers: getAdminHeaders(true),
        credentials: 'include',
        body: JSON.stringify({
          url: newSiteUrl.trim(),
          name: newSiteName.trim() || undefined,
          sector: newSiteSector,
          defaultProvince: newSiteProvince,
          industry: newSiteIndustry.trim() || undefined,
        }),
      });
      const data = await parseApiResponseJson(res, 'Could not add scrape link');
      if (data?.target && firebaseAuth.currentUser?.uid) {
        await saveAdminScraperTargetToFirestore(data.target);
      }
      if (Array.isArray(data.targets)) {
        setScraperTargets(data.targets);
      }
      await fetchScraperData();
      setNewSiteUrl('');
      setNewSiteName('');
      setActionNotice(
        `Added "${data?.target?.name || 'site'}" to the scrape list${
          firebaseAuth.currentUser?.uid ? ' and saved to Firestore' : ''
        }.`
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to add site to scrape list.');
    } finally {
      setAddingSite(false);
    }
  };

  const handleRemoveScraperSite = async (portalId: string, name: string) => {
    setBusyId(portalId);
    setError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/scraper/targets/${encodeURIComponent(portalId)}`, {
        method: 'DELETE',
        headers: getAdminHeaders(),
        credentials: 'include',
      });
      const data = await parseApiResponseJson(res, 'Could not remove custom site');
      if (firebaseAuth.currentUser?.uid) {
        await deleteAdminScraperTargetFromFirestore(portalId);
      }
      if (Array.isArray(data.targets)) {
        setScraperTargets(data.targets);
      }
      await fetchScraperData();
      setActionNotice(`Removed "${name}" from the scrape list.`);
    } catch (err: any) {
      setError(err?.message || 'Failed to remove site.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunManualScrape = async (opts?: { portalIds?: string[]; customOnly?: boolean; sector?: string }) => {
    setRunningScrape(true);
    setError(null);
    setActionNotice(null);
    try {
      if (firebaseAuth.currentUser?.uid) {
        await syncFirestoreWithServer();
      }

      const bodyPayload: Record<string, any> = {
        useLlmDeduction: false,
        maxListingPages: 1000,
        async: true,
      };
      if (opts?.portalIds && opts.portalIds.length > 0) {
        bodyPayload.portalIds = opts.portalIds;
      }
      if (opts?.customOnly) {
        bodyPayload.customOnly = true;
      }
      if (opts?.sector && opts.sector !== 'all') {
        bodyPayload.sectors = [opts.sector];
      }

      const res = await fetch('/api/scraper/run', {
        method: 'POST',
        headers: getAdminHeaders(true),
        credentials: 'include',
        body: JSON.stringify(bodyPayload),
      });
      const initialData = await parseApiResponseJson(res, 'Manual scrape failed');

      let finalData: any = initialData;
      if (initialData?.async && initialData?.jobId) {
        setActionNotice('Scrape started — crawling portals and parsing requirements...');
        const jobId = String(initialData.jobId);
        let consecutiveErrors = 0;
        const maxPollAttempts = 450;
        let completed = false;

        for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          try {
            const statusRes = await fetch(`/api/scraper/run/status/${encodeURIComponent(jobId)}`, {
              headers: getAdminHeaders(),
              credentials: 'include',
            });
            const statusData = await parseApiResponseJson(statusRes, 'Failed to check scrape progress');
            consecutiveErrors = 0;

            if (statusData.status === 'failed') {
              throw new Error(statusData.error || 'Manual scrape failed.');
            }
            if (statusData.status === 'completed') {
              finalData = statusData.result || statusData;
              completed = true;
              break;
            }
          } catch (pollErr: any) {
            consecutiveErrors++;
            if (pollErr?.status === 404 || consecutiveErrors >= 4) {
              throw pollErr;
            }
          }
        }

        if (!completed) {
          throw new Error('Scrape is still running in the background. Refresh shortly to view new vacancies.');
        }
      }

      if (Array.isArray(finalData?.vacancies) && finalData.vacancies.length > 0 && firebaseAuth.currentUser?.uid) {
        await saveScrapedVacanciesBatchToFirestore(finalData.vacancies);
      }
      await fetchScraperData();
      setActionNotice(
        `Scrape completed: ${finalData?.newlyScrapedCount ?? 0} newly extracted, ${finalData?.totalExtracted ?? 0} total stored vacancies, ${finalData?.deducedCount ?? 0} with pre-deduced qualifications.`
      );
    } catch (err: any) {
      setError(err?.message || 'Manual scrape failed.');
    } finally {
      setRunningScrape(false);
    }
  };

  if (!authUser) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-4">
          <ShieldCheck className="w-8 h-8 text-emerald-600 mx-auto" />
          <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">Spana Admin Console</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sign in with your administrator Google account to access platform governance.
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={onExitAdmin}
              className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Back to Spana
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAdminViewer) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-4">
          <ShieldCheck className="w-8 h-8 text-rose-600 mx-auto" />
          <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">Administrator Access Required</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Signed in as <strong>{authUser.email || authUser.uid}</strong>. Only authorized administrators appointed by the Master Admin can view /admin.
          </p>
          <button
            type="button"
            onClick={onExitAdmin}
            className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
          >
            Return to Builder
          </button>
        </div>
      </div>
    );
  }

  const users: any[] = overview?.users || [];
  const ads: any[] = overview?.advertisements || [];
  const metrics = overview?.frequentUsersMetrics || {
    registeredUsersCount: 0,
    frequentUsersCount: 0,
    activeCvUsersCount: 0,
  };
  const q = searchQuery.trim().toLowerCase();

  const filteredUsers = users.filter((u) => {
    if (!q) return true;
    return `${u.fullName || ''} ${u.email || ''} ${u.role || ''} ${u.uid}`.toLowerCase().includes(q);
  });

  const filteredAds = ads.filter((a) => {
    if (!q) return true;
    return `${a.companyName || ''} ${a.headline || ''} ${a.placement || ''}`.toLowerCase().includes(q);
  });

  const transactions: any[] = overview?.transactions || [];
  const renewalWatchlist: any[] = overview?.renewalWatchlist || [];
  const paymentSummary = overview?.paymentSummary || {
    totalRevenueZar: 0,
    totalPaidTransactions: 0,
    totalTrackedSubscriptions: 0,
    dueWithin30DaysCount: 0,
    dueWithin7DaysCount: 0,
    expiredCount: 0,
    remindersSentCount: 0,
    lastSweepAt: null,
  };

  const filteredTransactions = transactions.filter((t) => {
    if (!q) return true;
    return `${t.planLabel || ''} ${t.customerEmail || ''} ${t.customerName || ''} ${t.paystackReference || ''} ${t.status || ''}`
      .toLowerCase()
      .includes(q);
  });

  const filteredRenewals = renewalWatchlist.filter((r) => {
    if (!q) return true;
    return `${r.planTitle || ''} ${r.ownerName || ''} ${r.ownerEmail || ''} ${r.renewalStatus || ''} ${r.lastReference || ''}`
      .toLowerCase()
      .includes(q);
  });

  const filteredScraperTargets = scraperTargets.filter((t) => {
    if (scraperSectorFilter !== 'all' && t.sector !== scraperSectorFilter) return false;
    if (!q) return true;
    return `${t.name || ''} ${t.baseUrl || ''} ${(t.entryUrls || []).join(' ')} ${t.industry || ''} ${t.defaultProvince || ''}`
      .toLowerCase()
      .includes(q);
  });

  const filteredScrapedVacancies = scrapedVacancies.filter((v) => {
    if (scraperSectorFilter !== 'all' && v.sector !== scraperSectorFilter) return false;
    if (!q) return true;
    return `${v.jobTitle || ''} ${v.departmentOrCompany || ''} ${v.province || ''} ${v.educationRequired || ''} ${v.deductionSummary || ''}`
      .toLowerCase()
      .includes(q);
  });

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'scraper', label: `Scraper & Sites (${scraperTargets.length})`, icon: <Globe className="w-4 h-4" /> },
    { id: 'users', label: `Users & Admins (${users.length})`, icon: <Users className="w-4 h-4" /> },
    { id: 'ads', label: `Ad Strips (${ads.length})`, icon: <Megaphone className="w-4 h-4" /> },
    { id: 'payments', label: `Payments & Renewals (${transactions.length})`, icon: <Receipt className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col md:flex-row">
      {/* Persistent SaaS Sidebar */}
      <aside className="w-full md:w-64 shrink-0 bg-white dark:bg-slate-900 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between">
        <div>
          <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <p className="text-sm font-extrabold leading-none">Spana Admin</p>
                <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1">
                  {overview?.viewerIsMasterAdmin ? 'Master Admin' : 'Delegated Admin'}
                </p>
              </div>
            </div>
          </div>

          <nav className="p-3 flex md:flex-col gap-1 overflow-x-auto no-scrollbar">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  section === item.id
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="hidden md:block p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <p className="text-[11px] font-semibold text-slate-500 truncate">{authUser.email}</p>
          <button
            type="button"
            onClick={onExitAdmin}
            className="w-full px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>Back to App</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Utility Header */}
        <header className="h-16 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-sm sm:text-base font-extrabold truncate">
              Spana Admin / {navItems.find((n) => n.id === section)?.label}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative hidden sm:block">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search users, ads, payments..."
                className="pl-8 pr-3 py-1.5 w-60 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => void fetchOverview()}
              className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Refresh
            </button>
            <button
              type="button"
              onClick={onExitAdmin}
              className="md:hidden px-2 sm:px-3 py-1.5 rounded-md bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
            >
              App
            </button>
          </div>
        </header>

        <main className="p-4 sm:p-6 space-y-5 max-w-6xl w-full">
          {actionNotice && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              {actionNotice}
            </div>
          )}
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading Spana telemetry &amp; records...</span>
            </div>
          ) : (
            <>
              {section === 'overview' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Registered Users</p>
                      <p className="text-2xl font-black font-mono tabular-nums mt-1">
                        {metrics.registeredUsersCount}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                        {metrics.activeCvUsersCount} with saved CV
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Frequent Users (30d)</p>
                      <p className="text-2xl font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
                        {metrics.frequentUsersCount}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                        Drives dynamic Ad Strip rates
                      </p>
                    </div>
                    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Ad Strips</p>
                      <p className="text-2xl font-black font-mono tabular-nums mt-1">{ads.length}</p>
                      <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                        {ads.filter((a) => a.status === 'active').length} active · 7d Explore from R
                        {overview?.adPricing?.plans?.[0]?.explorePriceZar ?? 105}
                      </p>
                    </div>
                  </div>

                  {/* Billing & Renewal Summary Strip */}
                  <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-6 text-xs">
                      <div>
                        <p className="text-[10.5px] font-bold uppercase text-slate-500">Confirmed Payments</p>
                        <p className="text-lg font-black font-mono tabular-nums">
                          R{Number(paymentSummary.totalRevenueZar || 0).toLocaleString('en-ZA')}{' '}
                          <span className="text-xs font-semibold text-slate-500">
                            ({paymentSummary.totalPaidTransactions} paid)
                          </span>
                        </p>
                      </div>
                      <div>
                        <p className="text-[10.5px] font-bold uppercase text-slate-500">Renewals Due (&le;30d)</p>
                        <p className="text-lg font-black font-mono tabular-nums text-amber-600 dark:text-amber-400">
                          {paymentSummary.dueWithin30DaysCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10.5px] font-bold uppercase text-slate-500">Expired Plans</p>
                        <p className="text-lg font-black font-mono tabular-nums text-rose-600 dark:text-rose-400">
                          {paymentSummary.expiredCount}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSection('payments')}
                        className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        View Payments &amp; Renewals
                      </button>
                      <button
                        type="button"
                        disabled={runningRenewals}
                        onClick={() => void handleRunRenewalReminders()}
                        className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CalendarClock className="w-3 h-3" />
                        <span>{runningRenewals ? 'Checking...' : 'Run Renewal Reminders'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Ad Pricing Table */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Live Frequent-User Ad Strip Rates
                      </h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {overview?.adPricing?.pricingFormulaDescription}
                      </p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-2.5">Duration</th>
                            <th className="px-4 py-2.5">Explore Only</th>
                            <th className="px-4 py-2.5">Apply Only</th>
                            <th className="px-4 py-2.5">Explore + Apply</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                          {(overview?.adPricing?.plans || []).map((pl: any) => (
                            <tr key={pl.durationDays}>
                              <td className="px-4 py-2.5 font-sans font-bold">{pl.label}</td>
                              <td className="px-4 py-2.5">R{pl.explorePriceZar}</td>
                              <td className="px-4 py-2.5">R{pl.applyPriceZar}</td>
                              <td className="px-4 py-2.5 font-bold text-emerald-700 dark:text-emerald-400">
                                R{pl.bothPriceZar}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {section === 'users' && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-xs font-extrabold uppercase tracking-wider">
                        Registered Users &amp; Admin Privileges
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        {overview?.viewerIsMasterAdmin
                          ? 'Master Admin controls active — you can appoint or revoke other platform admins.'
                          : 'View-only list. Only the Master Admin (f.masingi@gmail.com) can modify admin privileges.'}
                      </p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase">
                        <tr>
                          <th className="px-4 py-2.5">User</th>
                          <th className="px-4 py-2.5">Role</th>
                          <th className="px-4 py-2.5">Job Match Freq</th>
                          <th className="px-4 py-2.5">Ads Opt-Out</th>
                          <th className="px-4 py-2.5">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {filteredUsers.map((u) => {
                          const isMaster = Boolean(u.isMasterAdmin);
                          const isRowAdmin = u.role === 'admin' || isMaster;
                          return (
                            <tr key={u.uid}>
                              <td className="px-4 py-2.5">
                                <p className="font-bold text-slate-900 dark:text-white">
                                  {u.fullName || 'Registered Member'}
                                </p>
                                <p className="text-[11px] text-slate-500">{u.email || u.uid}</p>
                              </td>
                              <td className="px-4 py-2.5">
                                {isMaster ? (
                                  <span className="inline-flex items-center gap-1 font-bold text-amber-600 dark:text-amber-400">
                                    <Crown className="w-3.5 h-3.5" /> Master Admin
                                  </span>
                                ) : isRowAdmin ? (
                                  <span className="font-bold text-emerald-700 dark:text-emerald-400">Admin</span>
                                ) : (
                                  <span className="text-slate-500">Candidate</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 capitalize">{u.jobMatchFrequency || 'daily'}</td>
                              <td className="px-4 py-2.5">{u.adOptOut ? 'Opted Out' : 'Enabled'}</td>
                              <td className="px-4 py-2.5">
                                {overview?.viewerIsMasterAdmin && !isMaster ? (
                                  <button
                                    type="button"
                                    disabled={busyId === u.uid}
                                    onClick={() => void handleToggleAdminRole(u)}
                                    className={`px-2 sm:px-3 py-1.5 rounded-md text-[11px] font-bold cursor-pointer ${
                                      isRowAdmin
                                        ? 'border border-rose-300 text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-300'
                                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                                    }`}
                                  >
                                    {busyId === u.uid
                                      ? 'Saving...'
                                      : isRowAdmin
                                      ? 'Revoke Admin'
                                      : 'Make Admin'}
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {section === 'ads' && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider">Rectangular Ad Strips</h2>
                  </div>
                  {filteredAds.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">No advertisements purchased yet.</div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase">
                          <tr>
                            <th className="px-4 py-2.5">Advertiser</th>
                            <th className="px-4 py-2.5">Placement &amp; Duration</th>
                            <th className="px-4 py-2.5">Price</th>
                            <th className="px-4 py-2.5">Status</th>
                            <th className="px-4 py-2.5">Moderate</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {filteredAds.map((a) => (
                            <tr key={a.adId}>
                              <td className="px-4 py-2.5">
                                <p className="font-bold">{a.companyName}</p>
                                <p className="text-[11px] text-slate-500 truncate max-w-xs">{a.headline}</p>
                              </td>
                              <td className="px-4 py-2.5 capitalize">
                                {a.placement} · {a.durationDays}d
                              </td>
                              <td className="px-4 py-2.5 font-mono tabular-nums">R{a.priceZar}</td>
                              <td className="px-4 py-2.5 uppercase font-bold text-[11px]">{a.status}</td>
                              <td className="px-4 py-2.5">
                                {(a.status === 'active' || a.status === 'paused') && (
                                  <button
                                    type="button"
                                    disabled={busyId === a.adId}
                                    onClick={() => void handleToggleAdStatus(a)}
                                    className="px-2 sm:px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-bold cursor-pointer"
                                  >
                                    {a.status === 'active' ? 'Pause' : 'Activate'}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {section === 'payments' && (
                <div className="space-y-5">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                          <CalendarClock className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Plan Expiry &amp; Renewal Reminder Schedule</span>
                        </h2>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Automated reminders dispatch at 30d, 7d, and 1d prior to expiry ({paymentSummary.remindersSentCount} sent across {paymentSummary.totalTrackedSubscriptions} tracked plans).
                          {paymentSummary.lastSweepAt
                            ? ` Last check: ${new Date(paymentSummary.lastSweepAt).toLocaleString('en-ZA')}.`
                            : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={runningRenewals}
                        onClick={() => void handleRunRenewalReminders()}
                        className="px-2 sm:px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>{runningRenewals ? 'Running Sweep...' : 'Send Due Renewal Reminders Now'}</span>
                      </button>
                    </div>

                    {filteredRenewals.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No renewable subscriptions or active ad strips tracked yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase">
                            <tr>
                              <th className="px-4 py-2.5">Plan / Asset</th>
                              <th className="px-4 py-2.5">Owner</th>
                              <th className="px-4 py-2.5">Last Paid</th>
                              <th className="px-4 py-2.5">Renewal / Expiry</th>
                              <th className="px-4 py-2.5">Days Left</th>
                              <th className="px-4 py-2.5">Reminders Sent</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                            {filteredRenewals.map((r) => (
                              <tr key={r.id}>
                                <td className="px-4 py-2.5">
                                  <p className="font-bold">{r.planTitle}</p>
                                  <p className="text-[10.5px] text-slate-500">
                                    R{r.priceZar} · {r.renewable ? 'Renewable' : 'Once-off'}
                                  </p>
                                </td>
                                <td className="px-4 py-2.5">
                                  <p className="font-semibold">{r.ownerName}</p>
                                  <p className="text-[10.5px] text-slate-500">{r.ownerEmail || r.ownerUid}</p>
                                </td>
                                <td className="px-4 py-2.5 tabular-nums">
                                  {r.paidAt ? new Date(r.paidAt).toLocaleDateString('en-ZA') : '—'}
                                </td>
                                <td className="px-4 py-2.5 tabular-nums">
                                  {new Date(r.expiresAt).toLocaleDateString('en-ZA')}
                                </td>
                                <td className="px-4 py-2.5 font-mono tabular-nums font-bold">
                                  <span
                                    className={
                                      r.daysRemaining <= 0
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : r.daysRemaining <= 7
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                    }
                                  >
                                    {r.daysRemaining <= 0 ? `Expired (${r.daysRemaining}d)` : `${r.daysRemaining}d`}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                                  {Array.isArray(r.remindersSent) && r.remindersSent.length > 0
                                    ? r.remindersSent.join(', ')
                                    : 'None yet'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                        <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Payment Trace Ledger ({filteredTransactions.length})</span>
                      </h2>
                    </div>
                    {filteredTransactions.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">No payments recorded yet.</div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase">
                            <tr>
                              <th className="px-4 py-2.5">Date Paid</th>
                              <th className="px-4 py-2.5">Account / Customer</th>
                              <th className="px-4 py-2.5">Plan / Item</th>
                              <th className="px-4 py-2.5">Amount</th>
                              <th className="px-4 py-2.5">Reference</th>
                              <th className="px-4 py-2.5">Expiry / Renewal</th>
                              <th className="px-4 py-2.5">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                            {filteredTransactions.map((tx) => (
                              <tr key={tx.transactionId}>
                                <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">
                                  {new Date(tx.paidAt).toLocaleString('en-ZA')}
                                </td>
                                <td className="px-4 py-2.5">
                                  <p className="font-semibold">{tx.customerName || 'Spana User'}</p>
                                  <p className="text-[10.5px] text-slate-500">{tx.customerEmail || tx.userId}</p>
                                </td>
                                <td className="px-4 py-2.5 font-bold">{tx.planLabel}</td>
                                <td className="px-4 py-2.5 font-mono tabular-nums font-bold">R{tx.amountZAR}</td>
                                <td className="px-4 py-2.5 font-mono text-[10.5px] text-slate-500">
                                  {tx.paystackReference}
                                </td>
                                <td className="px-4 py-2.5 tabular-nums">
                                  {tx.expiresAt ? new Date(tx.expiresAt).toLocaleDateString('en-ZA') : 'One-off'}
                                </td>
                                <td className="px-4 py-2.5 uppercase font-bold text-[11px]">
                                  <span
                                    className={
                                      tx.status === 'success'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : tx.status === 'failed'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-amber-600 dark:text-amber-400'
                                    }
                                  >
                                    {tx.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {section === 'scraper' && (
                <div className="space-y-5">
                  {/* Top Summary Metrics */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Configured Sites</p>
                      <p className="text-2xl font-black mt-1 tabular-nums">{scraperTargets.length}</p>
                      <p className="text-[11px] text-slate-500 mt-1">{scraperStats.customTargetCount} admin-added links</p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Stored Vacancies</p>
                      <p className="text-2xl font-black mt-1 tabular-nums text-emerald-700 dark:text-emerald-400">
                        {scrapedVacancies.length}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">Persisted for Explore & Apply</p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Qualifications Deduced</p>
                      <p className="text-2xl font-black mt-1 tabular-nums text-blue-700 dark:text-blue-400">
                        {scrapedVacancies.filter((v) => Boolean(v.deducedRequirements)).length}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">Stored directly with each vacancy</p>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                      <p className="text-[11px] font-bold text-slate-500 uppercase">Last Crawl</p>
                      <p className="text-sm font-black mt-2 tabular-nums">
                        {scraperStats.lastFetchedAt && !scraperStats.lastFetchedAt.startsWith('1970')
                          ? new Date(scraperStats.lastFetchedAt).toLocaleString('en-ZA')
                          : 'Not yet run'}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1">Deduces on every scrape</p>
                    </div>
                  </div>

                  {/* Manual Scrape Controls + Add Custom Site Form */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h2 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                            <Globe className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Manual Scrape Controls</span>
                          </h2>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Crawl only the manual site links saved below by the admin, save each vacancy&apos;s full original text and source URL, and run structured Gemini analysis.
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Sector:</label>
                        <select
                          value={scraperSectorFilter}
                          onChange={(e) => setScraperSectorFilter(e.target.value as any)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
                        >
                          <option value="all">All Saved Sites ({scraperTargets.length})</option>
                          <option value="public_sector">Public Sector & Municipalities</option>
                          <option value="institution">Institutions, Universities & SETAs</option>
                          <option value="company">Private SA Companies</option>
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={runningScrape || scraperTargets.length === 0}
                          onClick={() => void handleRunManualScrape({ sector: scraperSectorFilter })}
                          className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {runningScrape ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {runningScrape
                              ? 'Scraping & Analysing Vacancies...'
                              : scraperSectorFilter === 'all'
                              ? 'Run Manual Scrape (All Saved Links)'
                              : `Run Scrape (${scraperSectorFilter.replace('_', ' ')})`}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={pullingVacanciesFile || runningScrape}
                          onClick={() => void handlePullVacanciesFile()}
                          className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                          title="Pull latest vacancies from independent app file (data/vacancies.json) and sync to Firestore"
                        >
                          {pullingVacanciesFile ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          )}
                          <span>Pull App Vacancies File</span>
                        </button>
                      </div>
                    </div>

                    <form
                      onSubmit={(e) => void handleAddScraperSite(e)}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
                    >
                      <h2 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                        <Plus className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Add Site or Link to Scrape List</span>
                      </h2>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="sm:col-span-2">
                          <input
                            type="url"
                            required
                            value={newSiteUrl}
                            onChange={(e) => setNewSiteUrl(e.target.value)}
                            placeholder="https://careers.company.co.za/vacancies or direct vacancy link"
                            className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                          />
                        </div>
                        <input
                          type="text"
                          value={newSiteName}
                          onChange={(e) => setNewSiteName(e.target.value)}
                          placeholder="Site / Employer Name (optional)"
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                        />
                        <select
                          value={newSiteSector}
                          onChange={(e) => setNewSiteSector(e.target.value as any)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                        >
                          <option value="company">Company</option>
                          <option value="public_sector">Public Sector / Municipality</option>
                          <option value="institution">Institution / University / SETA</option>
                        </select>
                        <select
                          value={newSiteProvince}
                          onChange={(e) => setNewSiteProvince(e.target.value)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                        >
                          <option value="National">National</option>
                          <option value="Gauteng">Gauteng</option>
                          <option value="Western Cape">Western Cape</option>
                          <option value="KwaZulu-Natal">KwaZulu-Natal</option>
                          <option value="Eastern Cape">Eastern Cape</option>
                          <option value="Limpopo">Limpopo</option>
                          <option value="Mpumalanga">Mpumalanga</option>
                          <option value="Free State">Free State</option>
                          <option value="North West">North West</option>
                          <option value="Northern Cape">Northern Cape</option>
                        </select>
                        <input
                          type="text"
                          value={newSiteIndustry}
                          onChange={(e) => setNewSiteIndustry(e.target.value)}
                          placeholder="Industry (e.g. Mining, Banking)"
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={addingSite || !newSiteUrl.trim()}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {addingSite ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                          <span>Add to Scrape List</span>
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* SAQA / NQF Canonical Qualification Reference Engine */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                          <span>SAQA / NQF Reference Database Sync</span>
                        </h2>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Background scraper &amp; normalizer populating Firestore <code>qualifications_reference</code> in batches of 500 for indexed live vacancy &amp; CV resolution.
                        </p>
                      </div>
                      <div className="flex items-center gap-4 text-xs tabular-nums">
                        <div>
                          <span className="text-slate-500">Active: </span>
                          <span className="font-black text-emerald-700 dark:text-emerald-400">{qualStats.activeCount}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Inactive: </span>
                          <span className="font-bold text-slate-600 dark:text-slate-300">{qualStats.inactiveCount}</span>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        Official SA Qualification Source URLs (one per line — paste additional links from reference PDF)
                      </label>
                      <textarea
                        rows={3}
                        value={qualSourceUrlsText}
                        onChange={(e) => setQualSourceUrlsText(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
                      />
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[11px] text-slate-500">
                          Batch upsert size: 500 · Deprecated records marked inactive
                        </span>
                        <button
                          type="button"
                          disabled={runningQualSync}
                          onClick={() => void handleSyncQualificationReference()}
                          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          {runningQualSync ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5" />
                          )}
                          <span>{runningQualSync ? 'Syncing SAQA Reference...' : 'Sync SAQA / NQF Reference'}</span>
                        </button>
                      </div>
                    </div>

                    {qualRuns.length > 0 && (
                      <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-800 pt-2">
                        <table className="w-full text-left text-[11px]">
                          <thead className="text-slate-500 uppercase">
                            <tr>
                              <th className="py-1.5 pr-3">Run</th>
                              <th className="py-1.5 pr-3">Status</th>
                              <th className="py-1.5 pr-3">Links</th>
                              <th className="py-1.5 pr-3">Added</th>
                              <th className="py-1.5 pr-3">Updated</th>
                              <th className="py-1.5 pr-3">Deactivated</th>
                              <th className="py-1.5">Completed</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                            {qualRuns.slice(0, 6).map((r) => (
                              <tr key={r.runId}>
                                <td className="py-1.5 pr-3 font-mono text-[10px]">{r.runId}</td>
                                <td className="py-1.5 pr-3 font-bold capitalize">
                                  {String(r.status || '').replace(/_/g, ' ')}
                                </td>
                                <td className="py-1.5 pr-3">{r.sourceLinksProcessed ?? 0}</td>
                                <td className="py-1.5 pr-3 text-emerald-700 dark:text-emerald-400 font-bold">+{r.recordsAdded ?? 0}</td>
                                <td className="py-1.5 pr-3">{r.recordsUpdated ?? 0}</td>
                                <td className="py-1.5 pr-3">{r.recordsDeactivated ?? 0}</td>
                                <td className="py-1.5 text-slate-500">
                                  {r.completedAt ? new Date(r.completedAt).toLocaleString() : 'Running...'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Scrape Sites & Links List */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider">
                        Scrape Sites & Links ({filteredScraperTargets.length})
                      </h2>
                    </div>
                    <div className="overflow-x-auto max-h-96">
                      {filteredScraperTargets.length === 0 ? (
                        <div className="p-8 text-center text-xs text-slate-500">
                          No manual scrape links saved yet. Add a careers page or vacancy URL above to begin.
                        </div>
                      ) : (
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase sticky top-0">
                          <tr>
                            <th className="px-4 py-2.5">Site / Portal</th>
                            <th className="px-4 py-2.5">Sector & Province</th>
                            <th className="px-4 py-2.5">Last Crawl Stats</th>
                            <th className="px-4 py-2.5 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {filteredScraperTargets.map((t) => (
                            <tr key={t.portalId}>
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold">{t.name}</span>
                                  {t.isCustom && (
                                    <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                                      Custom
                                    </span>
                                  )}
                                </div>
                                <a
                                  href={t.entryUrls?.[0] || t.baseUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 break-all"
                                >
                                  <span>{t.entryUrls?.[0] || t.baseUrl}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </td>
                              <td className="px-4 py-2.5">
                                <p className="font-semibold capitalize">{String(t.sector || '').replace('_', ' ')}</p>
                                <p className="text-[11px] text-slate-500">{t.defaultProvince} · {t.industry}</p>
                              </td>
                              <td className="px-4 py-2.5 text-[11px]">
                                {t.lastSummary ? (
                                  <div>
                                    <p className="font-semibold">
                                      {t.lastSummary.postingsExtracted} extracted ({t.lastSummary.listingPagesVisited} pages)
                                    </p>
                                    {t.lastSummary.errors?.length > 0 && (
                                      <p className="text-amber-600 dark:text-amber-400 truncate max-w-xs">
                                        {t.lastSummary.errors[0]}
                                      </p>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-slate-400">Ready</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                                <button
                                  type="button"
                                  disabled={runningScrape}
                                  onClick={() => void handleRunManualScrape({ portalIds: [t.portalId] })}
                                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <Play className="w-3 h-3 text-emerald-600" />
                                  <span>Scrape</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleStartEditScraperSite(t)}
                                  className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3 text-blue-600" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === t.portalId}
                                  onClick={() => void handleRemoveScraperSite(t.portalId, t.name)}
                                  className="px-2 py-1 rounded border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      )}
                    </div>
                  </div>

                  {/* Edit Scraper Target Modal */}
                  {editingScraperTarget && (
                    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
                      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                          <h3 className="text-sm font-extrabold uppercase tracking-wider flex items-center gap-2">
                            <Pencil className="w-4 h-4 text-blue-600" />
                            <span>Edit Scraper Site: {editingScraperTarget.name}</span>
                          </h3>
                          <button
                            type="button"
                            onClick={() => setEditingScraperTarget(null)}
                            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs font-bold"
                          >
                            Cancel
                          </button>
                        </div>
                        <form onSubmit={handleSaveEditedScraperSite} className="space-y-3.5 text-xs">
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Site / Portal Name</label>
                            <input
                              type="text"
                              value={editSiteName}
                              onChange={(e) => setEditSiteName(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              required
                            />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Careers / Vacancy URL</label>
                            <input
                              type="url"
                              value={editSiteUrl}
                              onChange={(e) => setEditSiteUrl(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              required
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Sector</label>
                              <select
                                value={editSiteSector}
                                onChange={(e) => setEditSiteSector(e.target.value as any)}
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              >
                                <option value="company">Private Company</option>
                                <option value="public_sector">Public Sector & Government</option>
                                <option value="institution">Institution / SETA / Academia</option>
                              </select>
                            </div>
                            <div>
                              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Province</label>
                              <input
                                type="text"
                                value={editSiteProvince}
                                onChange={(e) => setEditSiteProvince(e.target.value)}
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Industry</label>
                            <input
                              type="text"
                              value={editSiteIndustry}
                              onChange={(e) => setEditSiteIndustry(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                          </div>
                          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => setEditingScraperTarget(null)}
                              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingEditSite}
                              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                            >
                              {savingEditSite && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              <span>Save Changes</span>
                            </button>
                          </div>
                        </form>
                      </div>
                    </div>
                  )}

                  {/* Stored Vacancies & Deduced Qualifications */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                      <h2 className="text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Stored Vacancies & Deduced Qualifications ({filteredScrapedVacancies.length})</span>
                      </h2>
                      {filteredScrapedVacancies.length > 0 && (
                        confirmClearVacancies ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={clearingVacancies}
                              onClick={() => void handleClearAllVacancies()}
                              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {clearingVacancies ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                              <span>Confirm Clear ({filteredScrapedVacancies.length})</span>
                            </button>
                            <button
                              type="button"
                              disabled={clearingVacancies}
                              onClick={() => setConfirmClearVacancies(false)}
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={clearingVacancies}
                            onClick={() => setConfirmClearVacancies(true)}
                            className="px-2.5 py-1 rounded border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            title="Clear all stored vacancies and deduced qualifications"
                          >
                            {clearingVacancies ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                            <span>Clear Jobs</span>
                          </button>
                        )
                      )}
                    </div>
                    {filteredScrapedVacancies.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No crawled vacancies stored yet. Add a site or click "Run Manual Scrape (All Sites)" to crawl & deduce qualifications.
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-96">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-800/60 text-[11px] text-slate-500 uppercase sticky top-0">
                            <tr>
                              <th className="px-4 py-2.5">Vacancy & Employer</th>
                              <th className="px-4 py-2.5">Province / Industry</th>
                              <th className="px-4 py-2.5">Deduced Qualifications Stored</th>
                              <th className="px-4 py-2.5 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                            {filteredScrapedVacancies.slice(0, 100).map((v) => (
                              <tr key={v.id}>
                                <td className="px-4 py-2.5">
                                  <p className="font-bold">{v.jobTitle}</p>
                                  <p className="text-[11px] text-slate-500">{v.departmentOrCompany} · {v.portalName}</p>
                                </td>
                                <td className="px-4 py-2.5">
                                  <p className="font-semibold">{v.province}</p>
                                  <p className="text-[11px] text-slate-500">{v.industry}</p>
                                </td>
                                <td className="px-4 py-2.5">
                                  <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                                    {v.deductionSummary || v.educationRequired}
                                  </p>
                                  {v.deducedRequirements?.academic?.[0] && (
                                    <p className="text-[10.5px] text-slate-500">
                                      {v.deducedRequirements.academic[0].qualification_name} ({v.deducedRequirements.academic[0].nqf_level})
                                    </p>
                                  )}
                                  {(v.salary || v.verifiedSalaryDisplay || v.salaryRange) && (
                                    <p className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mt-0.5">
                                      {v.salary || v.verifiedSalaryDisplay || v.salaryRange}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPreviewVacancy(v)}
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <span>Details</span>
                                  </button>
                                  <a
                                    href={v.sourceUrl || v.postingUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <span>Source</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditVacancy(v)}
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3 text-blue-600" />
                                    <span>Edit</span>
                                  </button>
                                  {confirmDeleteVacancyId === v.id ? (
                                    <span className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={deletingVacancyId === v.id}
                                        onClick={() => void handleDeleteVacancy(v.id, v.jobTitle)}
                                        className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                      >
                                        {deletingVacancyId === v.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                                        <span>Confirm</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteVacancyId(null)}
                                        className="px-1.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-bold hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={deletingVacancyId === v.id}
                                      onClick={() => setConfirmDeleteVacancyId(v.id)}
                                      className="px-2 py-1 rounded border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                    >
                                      {deletingVacancyId === v.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                                      <span>Delete</span>
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Edit Stored Vacancy Modal */}
                  {editingVacancy && (
                    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
                      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
                        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
                          <h3 className="text-sm font-extrabold uppercase tracking-wider flex items-center gap-2">
                            <Pencil className="w-4 h-4 text-blue-600" />
                            <span>Edit Vacancy: {editingVacancy.jobTitle}</span>
                          </h3>
                          <button
                            type="button"
                            onClick={() => setEditingVacancy(null)}
                            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs font-bold"
                          >
                            Cancel
                          </button>
                        </div>
                        <form onSubmit={handleSaveEditedVacancy} className="space-y-3.5 text-xs">
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Job Title</label>
                            <input
                              type="text"
                              value={editVacJobTitle}
                              onChange={(e) => setEditVacJobTitle(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              required
                            />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Employer / Department</label>
                            <input
                              type="text"
                              value={editVacCompany}
                              onChange={(e) => setEditVacCompany(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              required
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Province</label>
                              <input
                                type="text"
                                value={editVacProvince}
                                onChange={(e) => setEditVacProvince(e.target.value)}
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">City / Location</label>
                              <input
                                type="text"
                                value={editVacLocation}
                                onChange={(e) => setEditVacLocation(e.target.value)}
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Industry</label>
                              <input
                                type="text"
                                value={editVacIndustry}
                                onChange={(e) => setEditVacIndustry(e.target.value)}
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Closing Date</label>
                              <input
                                type="text"
                                value={editVacClosingDate}
                                onChange={(e) => setEditVacClosingDate(e.target.value)}
                                placeholder="e.g. 2026-12-31"
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              />
                            </div>
                            <div>
                              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Salary / Stipend</label>
                              <input
                                type="text"
                                value={editVacSalary}
                                onChange={(e) => setEditVacSalary(e.target.value)}
                                placeholder="e.g. R25,000 – R35,000 / month"
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Education / Minimum Qualification</label>
                            <input
                              type="text"
                              value={editVacEducation}
                              onChange={(e) => setEditVacEducation(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Deduced Summary Line</label>
                            <textarea
                              rows={2}
                              value={editVacDeduction}
                              onChange={(e) => setEditVacDeduction(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none resize-none"
                            />
                          </div>
                          <div>
                            <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-300">Posting URL</label>
                            <input
                              type="url"
                              value={editVacPostingUrl}
                              onChange={(e) => setEditVacPostingUrl(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:ring-2 focus:ring-emerald-500 outline-none"
                            />
                          </div>
                          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => setEditingVacancy(null)}
                              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingEditVacancy}
                              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                            >
                              {savingEditVacancy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              <span>Save Changes</span>
                            </button>
                          </div>
                        </form>
                      </div>
                    </div>
                  )}

                  {/* Admin Vacancy Details Modal (Original Text + Source Link + Step 2 Analysis) */}
                  {previewVacancy && (
                    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
                      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
                          <div>
                            <h3 className="text-sm font-black text-blue-700 dark:text-blue-400">
                              {previewVacancy.analysis?.job_title || previewVacancy.jobTitle}
                            </h3>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {previewVacancy.analysis?.employer || previewVacancy.departmentOrCompany} ·{' '}
                              {previewVacancy.analysis?.location || previewVacancy.location || previewVacancy.province}
                              {previewVacancy.analysis?.seniority ? ` · ${previewVacancy.analysis.seniority}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPreviewVacancy(null)}
                            className="text-xs font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          >
                            Close
                          </button>
                        </div>

                        <div className="p-5 overflow-y-auto space-y-4 text-xs">
                          {(previewVacancy.sourceUrl || previewVacancy.postingUrl) && (
                            <p className="text-[11px] break-all">
                              <strong className="text-slate-700 dark:text-slate-200">Source URL: </strong>
                              <a
                                href={previewVacancy.sourceUrl || previewVacancy.postingUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                              >
                                <span>{previewVacancy.sourceUrl || previewVacancy.postingUrl}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            </p>
                          )}

                          {Array.isArray(previewVacancy.analysis?.requirements) &&
                            previewVacancy.analysis.requirements.length > 0 && (
                              <div className="space-y-2">
                                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                                  Extracted Requirements ({previewVacancy.analysis.requirements.length})
                                </p>
                                <ul className="space-y-1.5">
                                  {previewVacancy.analysis.requirements.map((req: any, idx: number) => (
                                    <li
                                      key={idx}
                                      className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-0.5"
                                    >
                                      <div className="flex items-center justify-between gap-2 flex-wrap">
                                        <span className="font-semibold text-slate-900 dark:text-white">{req.text}</span>
                                        <span className="text-[10px] font-bold text-slate-500">
                                          {req.source === 'inferred' ? 'Typically required' : 'Stated'} · {req.type} ·{' '}
                                          {req.priority === 'must_have' ? 'Must-have' : 'Nice-to-have'}
                                        </span>
                                      </div>
                                      {req.evidence && (
                                        <p className="text-[10.5px] italic text-slate-500">
                                          Quote: &ldquo;{req.evidence}&rdquo;
                                        </p>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1.5">
                              Stored Original Text
                            </p>
                            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 max-h-64 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-700 dark:text-slate-300">
                              {previewVacancy.originalText || previewVacancy.summary || 'Original text not stored.'}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

            </>
          )}
        </main>
      </div>
    </div>
  );
};
