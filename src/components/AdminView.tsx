import { StudioSelect } from './StudioSelect';
import { StudioDialog } from './StudioDialog';
import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { makeFunctionReference } from 'convex/server';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  FolderKanban,
  HardDrive,
  Layers,
  Lock,
  LogOut,
  Pencil,
  PenTool,
  Plus,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { AccentColor, ShowToast } from '../types/workspace';
import { BrandMark } from './BrandMark';
import { ConfirmDialog } from './ConfirmDialog';
import { friendlyError } from '../utils/friendlyError';
import {
  BUILTIN_ADDONS,
  formatBytes,
  formatCountCap,
  formatPlanPrice,
  formatStorageCap,
  normalizeAddonKey,
  slugifyPlanName,
  usageRatio,
  type AdminOverviewData,
  type AdminPlanRow,
  type AdminUserRow,
  type BillingPeriod,
  type UserRole,
} from '../utils/planLimits';

const qAdminOverview = makeFunctionReference<'query'>('admin:getOverview');
const qAdminAiUsage = makeFunctionReference<'query'>('aiRecap:getAdminAiUsage');
const mSetFeatureAiEnabled = makeFunctionReference<'mutation'>('aiRecap:setFeatureAiEnabled');
const mSetGlobalAiBudgets = makeFunctionReference<'mutation'>('aiRecap:setGlobalAiBudgets');
const mResetUserAiCounters = makeFunctionReference<'mutation'>('aiRecap:resetUserAiCounters');
const mResetGlobalAiCounters = makeFunctionReference<'mutation'>('aiRecap:resetGlobalAiCounters');
const mSetUserAiOverride = makeFunctionReference<'mutation'>('aiRecap:setUserAiOverride');
const mSeedStarterPlans = makeFunctionReference<'mutation'>('admin:seedStarterPlans');
const mUpdateUserAccess = makeFunctionReference<'mutation'>('admin:updateUserAccess');
const mUpsertPlan = makeFunctionReference<'mutation'>('admin:upsertPlan');
const mTogglePlanLanding = makeFunctionReference<'mutation'>('admin:togglePlanLanding');
const mSetDefaultPlan = makeFunctionReference<'mutation'>('admin:setDefaultPlan');
const mReorderPlan = makeFunctionReference<'mutation'>('admin:reorderPlan');
const mDeletePlan = makeFunctionReference<'mutation'>('admin:deletePlan');

const ACCENTS: { id: AccentColor; label: string }[] = [
  { id: 'cobalt', label: 'Cobalt' },
  { id: 'vermilion', label: 'Vermilion' },
  { id: 'marigold', label: 'Marigold' },
  { id: 'mint', label: 'Mint' },
  { id: 'orchid', label: 'Orchid' },
];

const BILLING_PERIODS: { id: BillingPeriod; label: string }[] = [
  { id: 'free', label: 'Free' },
  { id: 'month', label: 'Per month' },
  { id: 'year', label: 'Per year' },
  { id: 'once', label: 'One-time' },
];

interface PlanFormState {
  planId?: string;
  name: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  accent: AccentColor;
  priceMonthly: string;
  currency: string;
  billingPeriod: BillingPeriod;
  maxSpaces: string;
  unlimitedSpaces: boolean;
  maxStorageMb: string;
  unlimitedStorage: boolean;
  maxFiles: string;
  unlimitedFiles: boolean;
  maxFileSizeKb: string;
  maxNotes: string;
  unlimitedNotes: boolean;
  maxTodos: string;
  unlimitedTodos: boolean;
  maxCanvasItems: string;
  unlimitedCanvasItems: boolean;
  maxDrawings: string;
  unlimitedDrawings: boolean;
  maxCommonplace: string;
  unlimitedCommonplace: boolean;
  maxConnections: string;
  unlimitedConnections: boolean;
  maxDesigns: string;
  unlimitedDesigns: boolean;
  maxDesignSystems: string;
  unlimitedDesignSystems: boolean;
  maxDesignTokens: string;
  unlimitedDesignTokens: boolean;
  maxLibraryComponents: string;
  unlimitedLibraryComponents: boolean;
  aiMessagesPerMonth: string;
  unlimitedAiMessages: boolean;
  aiChangesPerDay: string;
  unlimitedAiChanges: boolean;
  aiRecapsPerMonth: string;
  unlimitedAiRecaps: boolean;
  recallReviewsPerDay: string;
  unlimitedRecallReviews: boolean;
  recallGenPerDay: string;
  unlimitedRecallGenDay: boolean;
  recallGenPerMonth: string;
  unlimitedRecallGenMonth: boolean;
  features: string[];
  addons: string[];
  showOnLanding: boolean;
  isDefault: boolean;
  isHighlighted: boolean;
}

function emptyPlanForm(): PlanFormState {
  return {
    name: '',
    slug: '',
    slugTouched: false,
    description: '',
    accent: 'cobalt',
    priceMonthly: '0',
    currency: 'USD',
    billingPeriod: 'month',
    maxSpaces: '10',
    unlimitedSpaces: false,
    maxStorageMb: '50',
    unlimitedStorage: false,
    maxFiles: '120',
    unlimitedFiles: false,
    maxFileSizeKb: '1024',
    maxNotes: '500',
    unlimitedNotes: false,
    maxTodos: '600',
    unlimitedTodos: false,
    maxCanvasItems: '500',
    unlimitedCanvasItems: false,
    maxDrawings: '1000',
    unlimitedDrawings: false,
    maxCommonplace: '500',
    unlimitedCommonplace: false,
    maxConnections: '1000',
    unlimitedConnections: false,
    maxDesigns: '100',
    unlimitedDesigns: false,
    maxDesignSystems: '5',
    unlimitedDesignSystems: false,
    maxDesignTokens: '200',
    unlimitedDesignTokens: false,
    maxLibraryComponents: '50',
    unlimitedLibraryComponents: false,
    aiMessagesPerMonth: '200',
    unlimitedAiMessages: false,
    aiChangesPerDay: '100',
    unlimitedAiChanges: false,
    aiRecapsPerMonth: '16',
    unlimitedAiRecaps: false,
    recallReviewsPerDay: '15',
    unlimitedRecallReviews: false,
    recallGenPerDay: '5',
    unlimitedRecallGenDay: false,
    recallGenPerMonth: '80',
    unlimitedRecallGenMonth: false,
    features: ['Up to 10 studio spaces', '50 MB image storage'],
    addons: ['json_backup'],
    showOnLanding: false,
    isDefault: false,
    isHighlighted: false,
  };
}

function planToForm(plan: AdminPlanRow, duplicate = false): PlanFormState {
  return {
    planId: duplicate ? undefined : plan.id,
    name: duplicate ? `${plan.name} Copy` : plan.name,
    slug: duplicate ? `${plan.slug}-copy` : plan.slug,
    slugTouched: !duplicate,
    description: plan.description,
    accent: plan.accent,
    priceMonthly: String(plan.priceMonthly),
    currency: plan.currency,
    billingPeriod: plan.billingPeriod,
    maxSpaces: plan.maxSpaces === null ? '20' : String(plan.maxSpaces),
    unlimitedSpaces: plan.maxSpaces === null,
    maxStorageMb: plan.maxStorageMb === null ? '250' : String(plan.maxStorageMb),
    unlimitedStorage: plan.maxStorageMb === null,
    maxFiles: plan.maxFiles === null ? '250' : String(plan.maxFiles),
    unlimitedFiles: plan.maxFiles === null,
    maxFileSizeKb: String(plan.maxFileSizeKb),
    maxNotes: plan.maxNotes === null ? '500' : String(plan.maxNotes),
    unlimitedNotes: plan.maxNotes === null,
    maxTodos: plan.maxTodos === null ? '600' : String(plan.maxTodos),
    unlimitedTodos: plan.maxTodos === null,
    maxCanvasItems: plan.maxCanvasItems === null ? '500' : String(plan.maxCanvasItems),
    unlimitedCanvasItems: plan.maxCanvasItems === null,
    maxDrawings: plan.maxDrawings === null ? '1000' : String(plan.maxDrawings),
    unlimitedDrawings: plan.maxDrawings === null,
    maxCommonplace: plan.maxCommonplace === null ? '500' : String(plan.maxCommonplace),
    unlimitedCommonplace: plan.maxCommonplace === null,
    maxConnections: plan.maxConnections === null ? '1000' : String(plan.maxConnections),
    unlimitedConnections: plan.maxConnections === null,
    maxDesigns:
      plan.maxDesigns === null || plan.maxDesigns === undefined ? '100' : String(plan.maxDesigns),
    unlimitedDesigns: plan.maxDesigns === null,
    maxDesignSystems:
      plan.maxDesignSystems === null || plan.maxDesignSystems === undefined
        ? '5'
        : String(plan.maxDesignSystems),
    unlimitedDesignSystems: plan.maxDesignSystems === null,
    maxDesignTokens:
      plan.maxDesignTokens === null || plan.maxDesignTokens === undefined
        ? '200'
        : String(plan.maxDesignTokens),
    unlimitedDesignTokens: plan.maxDesignTokens === null,
    maxLibraryComponents:
      plan.maxLibraryComponents === null || plan.maxLibraryComponents === undefined
        ? '50'
        : String(plan.maxLibraryComponents),
    unlimitedLibraryComponents: plan.maxLibraryComponents === null,
    aiMessagesPerMonth:
      plan.aiMessagesPerMonth === null || plan.aiMessagesPerMonth === undefined
        ? '200'
        : String(plan.aiMessagesPerMonth),
    unlimitedAiMessages: plan.aiMessagesPerMonth === null,
    aiChangesPerDay:
      plan.aiChangesPerDay === null || plan.aiChangesPerDay === undefined
        ? '100'
        : String(plan.aiChangesPerDay),
    unlimitedAiChanges: plan.aiChangesPerDay === null,
    aiRecapsPerMonth:
      plan.aiRecapsPerMonth === null || plan.aiRecapsPerMonth === undefined
        ? '16'
        : String(plan.aiRecapsPerMonth),
    unlimitedAiRecaps: plan.aiRecapsPerMonth === null,
    recallReviewsPerDay:
      plan.recallReviewsPerDay === null || plan.recallReviewsPerDay === undefined
        ? '15'
        : String(plan.recallReviewsPerDay),
    unlimitedRecallReviews: plan.recallReviewsPerDay === null,
    recallGenPerDay:
      plan.recallGenPerDay === null || plan.recallGenPerDay === undefined
        ? '5'
        : String(plan.recallGenPerDay),
    unlimitedRecallGenDay: plan.recallGenPerDay === null,
    recallGenPerMonth:
      plan.recallGenPerMonth === null || plan.recallGenPerMonth === undefined
        ? '80'
        : String(plan.recallGenPerMonth),
    unlimitedRecallGenMonth: plan.recallGenPerMonth === null,
    features: [...plan.features],
    addons: [...plan.addons],
    showOnLanding: duplicate ? false : plan.showOnLanding,
    isDefault: duplicate ? false : plan.isDefault,
    isHighlighted: duplicate ? false : plan.isHighlighted,
  };
}

function parseLimitField(raw: string, unlimited: boolean, label: string, min = 1): number | null {
  if (unlimited) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min) {
    throw new Error(`${label} must be at least ${min} (or choose Unlimited).`);
  }
  return Math.round(num);
}

function formatDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

interface AdminViewProps {
  sessionToken: string;
  currentUserId?: string;
  standalone?: boolean;
  adminUser?: { name: string; email: string; avatarUrl?: string } | null;
  appUrl?: string;
  designUrl?: string;
  onSignOut?: () => void;
  onClose: () => void;
  onToast: ShowToast;
}

export const AdminView: React.FC<AdminViewProps> = ({
  sessionToken,
  currentUserId,
  standalone = false,
  adminUser,
  appUrl,
  designUrl,
  onSignOut,
  onClose,
  onToast,
}) => {
  const overview = useQuery(
    qAdminOverview,
    sessionToken ? { sessionToken } : 'skip'
  ) as AdminOverviewData | undefined;
  const aiUsage = useQuery(
    qAdminAiUsage,
    sessionToken ? { sessionToken } : 'skip'
  ) as
    | {
        monthKey: string;
        monthlyResetAt?: number;
        features: { master: boolean; recap: boolean; find: boolean; chat: boolean; recall?: boolean };
        caps: {
          recapUserMonth: number;
          recapGlobalMonth: number;
          interactiveUserMonth: number;
          interactiveGlobalMonth: number;
          recallGlobalMonth?: number;
        };
        globalCounters?: {
          chat: number;
          recap: number;
          recall: number;
        };
        totals: {
          monthCalls: number;
          monthTokens: number;
          monthPromptTokens: number;
          monthOutputTokens: number;
          monthBlocked: number;
          allTimeCalls: number;
          allTimeTokens: number;
          allTimeBlocked: number;
          monthByFeature: { recap: number; find: number; bear_chat: number; recall?: number };
          allTimeByFeature: { recap: number; find: number; bear_chat: number; recall?: number };
        };
        perUser: Array<{
          userId: string;
          name: string;
          email: string;
          role: string;
          planName?: string;
          isTestAccount?: boolean;
          aiEnabled: boolean;
          chatUsed?: number;
          chatLimit?: number | null;
          chatBonus?: number;
          dailyUsed?: number;
          dailyLimit?: number | null;
          recapUsed?: number;
          recapLimit?: number | null;
          hasOverride?: boolean;
          overrideMessages?: number | null;
          overrideDaily?: number | null;
          overrideMaxDesigns?: number | null;
          overrideMaxDesignSystems?: number | null;
          overrideMaxDesignTokens?: number | null;
          overrideMaxLibraryComponents?: number | null;
          designLimit?: number | null;
          monthCalls: number;
          monthTokens: number;
          allTimeCalls: number;
          allTimeTokens: number;
          blockedCount: number;
          byFeature: { recap: number; find: number; bear_chat: number; recall?: number };
          lastUsedAt: number | null;
        }>;
        auditLogs?: Array<{
          id: string;
          actorEmail: string;
          action: string;
          targetEmail: string | null;
          summary: string;
          createdAt: number;
        }>;
      }
    | undefined;

  const setFeatureAiMut = useMutation(mSetFeatureAiEnabled);
  const setGlobalAiBudgetsMut = useMutation(mSetGlobalAiBudgets);
  const resetUserAiCountersMut = useMutation(mResetUserAiCounters);
  const resetGlobalAiCountersMut = useMutation(mResetGlobalAiCounters);
  const setUserAiOverrideMut = useMutation(mSetUserAiOverride);
  const seedStarterPlansMut = useMutation(mSeedStarterPlans);
  const updateUserAccessMut = useMutation(mUpdateUserAccess);
  const upsertPlanMut = useMutation(mUpsertPlan);
  const togglePlanLandingMut = useMutation(mTogglePlanLanding);
  const setDefaultPlanMut = useMutation(mSetDefaultPlan);
  const reorderPlanMut = useMutation(mReorderPlan);
  const deletePlanMut = useMutation(mDeletePlan);

  const [tab, setTab] = useState<'users' | 'plans' | 'ai'>('users');
  const [busyAiFeature, setBusyAiFeature] = useState<string | null>(null);
  const [busyAiUserId, setBusyAiUserId] = useState<string | null>(null);
  const [budgetDraft, setBudgetDraft] = useState<{ chat: string; recap: string; recall: string } | null>(null);
  const [savingBudgets, setSavingBudgets] = useState(false);
  const [confirmGlobalReset, setConfirmGlobalReset] = useState(false);
  const [pendingUserReset, setPendingUserReset] = useState<{
    userId: string;
    name: string;
    email: string;
    chatUsed: number;
  } | null>(null);
  const [overrideModal, setOverrideModal] = useState<{
    userId: string;
    name: string;
    email: string;
    messages: string;
    unlimitedMessages: boolean;
    daily: string;
    unlimitedDaily: boolean;
    maxDesigns: string;
    unlimitedDesigns: boolean;
    hasOverride: boolean;
  } | null>(null);
  const [savingOverride, setSavingOverride] = useState(false);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'user'>('all');
  const [planFilter, setPlanFilter] = useState<string>('all');

  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [seedingPlans, setSeedingPlans] = useState(false);

  const [pendingRoleChange, setPendingRoleChange] = useState<{
    user: AdminUserRow;
    nextRole: UserRole;
  } | null>(null);

  const [editorForm, setEditorForm] = useState<PlanFormState | null>(null);
  const [showAdvancedLimits, setShowAdvancedLimits] = useState(false);
  const [featureDraft, setFeatureDraft] = useState('');
  const [addonDraft, setAddonDraft] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  const [planToDelete, setPlanToDelete] = useState<AdminPlanRow | null>(null);

  const filteredUsers = useMemo(() => {
    if (!overview) return [];
    const q = search.trim().toLowerCase();
    return overview.users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (planFilter !== 'all' && u.effectivePlanId !== planFilter) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.effectivePlanName.toLowerCase().includes(q)
      );
    });
  }, [overview, search, roleFilter, planFilter]);

  const handleSeedStarterPlans = async () => {
    setSeedingPlans(true);
    try {
      const res = (await seedStarterPlansMut({ sessionToken })) as {
        seeded: boolean;
        count: number;
      };
      if (res.seeded) {
        onToast(`Created ${res.count} starter plans (Free, Bronze, Silver, Gold).`);
      } else {
        onToast('Plans are already set up.');
      }
    } catch (err) {
      onToast(friendlyError(err, 'Could not create starter plans.'));
    } finally {
      setSeedingPlans(false);
    }
  };

  const handleConfirmRoleChange = async () => {
    if (!pendingRoleChange) return;
    const { user, nextRole } = pendingRoleChange;
    setPendingRoleChange(null);
    setBusyUserId(user.id);
    try {
      await updateUserAccessMut({
        sessionToken,
        targetUserId: user.id,
        role: nextRole,
      });
      onToast(
        nextRole === 'admin'
          ? `${user.name} is now an admin.`
          : `${user.name} is now a standard user.`
      );
    } catch (err) {
      onToast(friendlyError(err, 'Could not update role.'));
    } finally {
      setBusyUserId(null);
    }
  };

  const handlePlanAssignment = async (user: AdminUserRow, rawPlanId: string) => {
    setBusyUserId(user.id);
    try {
      const nextPlanId = rawPlanId === '__default__' ? null : rawPlanId;
      await updateUserAccessMut({
        sessionToken,
        targetUserId: user.id,
        planId: nextPlanId,
      });
      const label =
        nextPlanId === null
          ? 'default plan'
          : overview?.plans.find((p) => p.id === nextPlanId)?.name ?? 'selected plan';
      onToast(`Assigned ${user.name} to ${label}.`);
    } catch (err) {
      onToast(friendlyError(err, 'Could not update user plan.'));
    } finally {
      setBusyUserId(null);
    }
  };

  const handleToggleLanding = async (plan: AdminPlanRow) => {
    setBusyPlanId(plan.id);
    try {
      const next = !plan.showOnLanding;
      await togglePlanLandingMut({
        sessionToken,
        planId: plan.id,
        showOnLanding: next,
      });
      onToast(
        next
          ? `“${plan.name}” will show on the landing page.`
          : `“${plan.name}” hidden from the landing page.`
      );
    } catch (err) {
      onToast(friendlyError(err, 'Could not update landing page visibility.'));
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleSetDefault = async (plan: AdminPlanRow) => {
    if (plan.isDefault) return;
    setBusyPlanId(plan.id);
    try {
      await setDefaultPlanMut({ sessionToken, planId: plan.id });
      onToast(`“${plan.name}” is now the default plan for new users.`);
    } catch (err) {
      onToast(friendlyError(err, 'Could not set default plan.'));
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleReorder = async (plan: AdminPlanRow, direction: 'up' | 'down') => {
    setBusyPlanId(plan.id);
    try {
      await reorderPlanMut({ sessionToken, planId: plan.id, direction });
    } catch (err) {
      onToast(friendlyError(err, 'Could not reorder plans.'));
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleDeletePlan = async () => {
    if (!planToDelete) return;
    const target = planToDelete;
    setPlanToDelete(null);
    setBusyPlanId(target.id);
    try {
      await deletePlanMut({ sessionToken, planId: target.id });
      onToast(`Deleted “${target.name}”.`);
    } catch (err) {
      onToast(friendlyError(err, 'Could not delete plan.'));
    } finally {
      setBusyPlanId(null);
    }
  };

  const openNewPlan = () => {
    setEditorError(null);
    setFeatureDraft('');
    setAddonDraft('');
    setShowAdvancedLimits(false);
    setEditorForm(emptyPlanForm());
  };

  const openEditPlan = (plan: AdminPlanRow, duplicate = false) => {
    setEditorError(null);
    setFeatureDraft('');
    setAddonDraft('');
    setShowAdvancedLimits(false);
    setEditorForm(planToForm(plan, duplicate));
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editorForm) return;
    const invalid = e.currentTarget.querySelector<HTMLInputElement>('input:invalid');
    if (invalid) {
      invalid.focus();
      setEditorError(invalid.validationMessage);
      return;
    }
    setEditorError(null);

    try {
      const name = editorForm.name.trim();
      if (!name) throw new Error('Enter a plan name (for example, Gold or Silver).');
      const slug = slugifyPlanName(editorForm.slug || name);
      if (!slug) throw new Error('Enter a valid slug using letters or numbers.');

      const price = editorForm.billingPeriod === 'free' ? 0 : Number(editorForm.priceMonthly);
      if (!Number.isFinite(price) || price < 0) {
        throw new Error('Price must be 0 or higher.');
      }

      const maxFileSizeKb = Number(editorForm.maxFileSizeKb);
      if (!Number.isFinite(maxFileSizeKb) || maxFileSizeKb < 64 || maxFileSizeKb > 25_600) {
        throw new Error('Max single photo size must be between 64 KB and 25,600 KB.');
      }

      const payload = {
        sessionToken,
        ...(editorForm.planId ? { planId: editorForm.planId } : {}),
        slug,
        name,
        description: editorForm.description.trim(),
        accent: editorForm.accent,
        priceMonthly: price,
        currency: editorForm.currency.trim().toUpperCase() || 'USD',
        billingPeriod: editorForm.billingPeriod,
        maxSpaces: parseLimitField(editorForm.maxSpaces, editorForm.unlimitedSpaces, 'Max spaces'),
        maxStorageMb: parseLimitField(
          editorForm.maxStorageMb,
          editorForm.unlimitedStorage,
          'Max storage (MB)'
        ),
        maxFiles: parseLimitField(editorForm.maxFiles, editorForm.unlimitedFiles, 'Max photos'),
        maxFileSizeKb: Math.round(maxFileSizeKb),
        maxNotes: parseLimitField(editorForm.maxNotes, editorForm.unlimitedNotes, 'Max notes'),
        maxTodos: parseLimitField(editorForm.maxTodos, editorForm.unlimitedTodos, 'Max tasks'),
        maxCanvasItems: parseLimitField(
          editorForm.maxCanvasItems,
          editorForm.unlimitedCanvasItems,
          'Max canvas cards'
        ),
        maxDrawings: parseLimitField(
          editorForm.maxDrawings,
          editorForm.unlimitedDrawings,
          'Max drawings'
        ),
        maxCommonplace: parseLimitField(
          editorForm.maxCommonplace,
          editorForm.unlimitedCommonplace,
          'Max quotes'
        ),
        maxConnections: parseLimitField(
          editorForm.maxConnections,
          editorForm.unlimitedConnections,
          'Max connections'
        ),
        maxDesigns: parseLimitField(
          editorForm.maxDesigns,
          editorForm.unlimitedDesigns,
          'Max designs',
          0
        ),
        maxDesignSystems: parseLimitField(
          editorForm.maxDesignSystems,
          editorForm.unlimitedDesignSystems,
          'Max design systems',
          0
        ),
        maxDesignTokens: parseLimitField(
          editorForm.maxDesignTokens,
          editorForm.unlimitedDesignTokens,
          'Max design tokens / space',
          0
        ),
        maxLibraryComponents: parseLimitField(
          editorForm.maxLibraryComponents,
          editorForm.unlimitedLibraryComponents,
          'Max library components / space',
          0
        ),
        aiMessagesPerMonth: parseLimitField(
          editorForm.aiMessagesPerMonth,
          editorForm.unlimitedAiMessages,
          'Bear AI messages / month',
          0
        ),
        aiChangesPerDay: parseLimitField(
          editorForm.aiChangesPerDay,
          editorForm.unlimitedAiChanges,
          'Bear changes / day',
          0
        ),
        aiRecapsPerMonth: parseLimitField(
          editorForm.aiRecapsPerMonth,
          editorForm.unlimitedAiRecaps,
          'Weekly AI recaps / month',
          0
        ),
        recallReviewsPerDay: parseLimitField(
          editorForm.recallReviewsPerDay,
          editorForm.unlimitedRecallReviews,
          'Recall reviews / day',
          1
        ),
        recallGenPerDay: parseLimitField(
          editorForm.recallGenPerDay,
          editorForm.unlimitedRecallGenDay,
          'Recall generations / day',
          0
        ),
        recallGenPerMonth: parseLimitField(
          editorForm.recallGenPerMonth,
          editorForm.unlimitedRecallGenMonth,
          'Recall generations / month',
          0
        ),
        features: editorForm.features.map((f) => f.trim()).filter(Boolean),
        addons: editorForm.addons,
        showOnLanding: editorForm.showOnLanding,
        isDefault: editorForm.isDefault,
        isHighlighted: editorForm.isHighlighted,
      };

      setSavingPlan(true);
      await upsertPlanMut(payload);
      onToast(editorForm.planId ? `Saved “${name}”.` : `Created “${name}” plan.`);
      setEditorForm(null);
    } catch (err) {
      setEditorError(friendlyError(err, 'Could not save plan.'));
    } finally {
      setSavingPlan(false);
    }
  };

  const addFeatureToForm = () => {
    if (!editorForm) return;
    const text = featureDraft.trim();
    if (!text) return;
    setEditorForm({ ...editorForm, features: [...editorForm.features, text] });
    setFeatureDraft('');
  };

  const addCustomAddonToForm = () => {
    if (!editorForm) return;
    const key = normalizeAddonKey(addonDraft);
    if (!key) return;
    if (!editorForm.addons.includes(key)) {
      setEditorForm({ ...editorForm, addons: [...editorForm.addons, key] });
    }
    setAddonDraft('');
  };

  const toggleAddonInForm = (key: string) => {
    if (!editorForm) return;
    const exists = editorForm.addons.includes(key);
    setEditorForm({
      ...editorForm,
      addons: exists
        ? editorForm.addons.filter((k) => k !== key)
        : [...editorForm.addons, key],
    });
  };

  return (
    <div className={`admin-view ${standalone ? 'admin-view--standalone' : ''}`}>
      {standalone && (
        <nav className="admin-topbar" aria-label="Admin navigation">
          <div className="admin-topbar__brand">
            <BrandMark />
            <span className="admin-env-pill">
              <Shield size={12} />
              Admin
            </span>
            <span className="admin-topbar__host">admin.getberuang.com</span>
          </div>
          <div className="admin-topbar__actions">
            {appUrl && (
              <a href={appUrl} className="btn btn--secondary btn--sm">
                <ExternalLink size={13} />
                <span>Open App</span>
              </a>
            )}
            {designUrl && (
              <a href={designUrl} className="btn btn--secondary btn--sm">
                <PenTool size={13} />
                <span>Design</span>
              </a>
            )}
            {adminUser && (
              <div className="admin-topbar__user" title={adminUser.email}>
                {adminUser.avatarUrl ? (
                  <img src={adminUser.avatarUrl} alt="" className="admin-topbar__avatar" referrerPolicy="no-referrer" />
                ) : (
                  <span className="admin-topbar__initial" aria-hidden="true">
                    {(adminUser.name[0] || 'A').toUpperCase()}
                  </span>
                )}
                <div className="admin-topbar__meta">
                  <strong>{adminUser.name}</strong>
                  <span>{adminUser.email}</span>
                </div>
              </div>
            )}
            {onSignOut && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={onSignOut}>
                <LogOut size={14} />
                <span>Sign out</span>
              </button>
            )}
          </div>
        </nav>
      )}
      {/* Header */}
      <header className="admin-header">
        <div className="admin-header__left">
          {!standalone && (
            <button type="button" className="btn btn--secondary btn--sm" onClick={onClose}>
              <ArrowLeft size={14} />
              <span>Back to studio</span>
            </button>
          )}
          <div className="admin-title-group">
            <span className="admin-kicker">
              <Shield size={13} />
              Admin Console
            </span>
            <h1>Users, roles &amp; plan tiers</h1>
          </div>
        </div>

        <div className="admin-tabs" role="tablist" aria-label="Admin sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'users'}
            className={`admin-tab ${tab === 'users' ? 'is-active' : ''}`}
            onClick={() => setTab('users')}
          >
            <Users size={15} />
            <span>Users</span>
            {overview && <span className="admin-tab__count">{overview.summary.totalUsers}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'plans'}
            className={`admin-tab ${tab === 'plans' ? 'is-active' : ''}`}
            onClick={() => setTab('plans')}
          >
            <Layers size={15} />
            <span>Plans &amp; limits</span>
            {overview && <span className="admin-tab__count">{overview.summary.totalPlans}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'ai'}
            className={`admin-tab ${tab === 'ai' ? 'is-active' : ''}`}
            onClick={() => setTab('ai')}
          >
            <Sparkles size={15} />
            <span>AI &amp; Usage</span>
            {aiUsage && <span className="admin-tab__count">{aiUsage.totals.monthCalls}</span>}
          </button>
        </div>
      </header>

      {!overview ? (
        <div className="loading-skeleton admin-loading" aria-busy="true">
          <div className="skeleton-card" />
          <div className="skeleton-card" />
          <div className="skeleton-card" />
        </div>
      ) : (
        <div className="admin-body">
          {/* Live Summary Cards */}
          <section className="admin-stats" aria-label="Workspace totals">
            <article className="admin-stat admin-stat--cobalt">
              <div className="admin-stat__icon">
                <Users size={18} />
              </div>
              <div>
                <span className="admin-stat__label">Total users</span>
                <strong className="admin-stat__value">{overview.summary.totalUsers}</strong>
                <span className="admin-stat__sub">
                  {overview.summary.adminCount}{' '}
                  {overview.summary.adminCount === 1 ? 'admin' : 'admins'}
                </span>
              </div>
            </article>

            <article className="admin-stat admin-stat--mint">
              <div className="admin-stat__icon">
                <FolderKanban size={18} />
              </div>
              <div>
                <span className="admin-stat__label">Active spaces</span>
                <strong className="admin-stat__value">{overview.summary.totalSpaces}</strong>
                <span className="admin-stat__sub">Across all accounts</span>
              </div>
            </article>

            <article className="admin-stat admin-stat--vermilion">
              <div className="admin-stat__icon">
                <HardDrive size={18} />
              </div>
              <div>
                <span className="admin-stat__label">Storage used</span>
                <strong className="admin-stat__value">
                  {formatBytes(overview.summary.totalStorageBytes)}
                </strong>
                <span className="admin-stat__sub">
                  {overview.summary.totalFiles}{' '}
                  {overview.summary.totalFiles === 1 ? 'photo' : 'photos'}
                </span>
              </div>
            </article>

            <article className="admin-stat admin-stat--marigold">
              <div className="admin-stat__icon">
                <Sparkles size={18} />
              </div>
              <div>
                <span className="admin-stat__label">Plans configured</span>
                <strong className="admin-stat__value">{overview.summary.totalPlans}</strong>
                <span className="admin-stat__sub">
                  {overview.summary.landingPlansCount} marked for landing page
                </span>
              </div>
            </article>
          </section>

          {/* USERS TAB */}
          {tab === 'users' && (
            <section className="admin-panel" aria-label="All users">
              <div className="admin-toolbar">
                <div className="admin-search">
                  <Search size={15} />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name, email, or plan…"
                    aria-label="Search users"
                  />
                </div>

                <div className="admin-filters">
                  <div className="filter-tabs" role="group" aria-label="Filter by role">
                    {(['all', 'admin', 'user'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={`filter-tab ${roleFilter === r ? 'is-active' : ''}`}
                        onClick={() => setRoleFilter(r)}
                      >
                        {r === 'all' ? 'All roles' : r === 'admin' ? 'Admins' : 'Users'}
                      </button>
                    ))}
                  </div>

                  {overview.plans.length > 0 && (
                    <StudioSelect
                      className="admin-select"
                      aria-label="Filter by plan"
                      value={planFilter}
                      onChange={setPlanFilter}
                      options={[
                        { value: 'all', label: 'All plans' },
                        ...overview.plans.map(p => ({ value: p.id, label: p.name + ' (' + p.userCount + ')' })),
                      ]}
                    />
                  )}
                </div>
              </div>

              {overview.plans.length === 0 && (
                <div className="admin-notice">
                  <div>
                    <strong>No custom plans created yet.</strong>
                    <span>
                      Users are currently on the built-in Free limits (20 spaces, 15 MB). Seed
                      starter plans or create your own in Plans &amp; limits.
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={handleSeedStarterPlans}
                    disabled={seedingPlans}
                  >
                    <Sparkles size={14} />
                    <span>{seedingPlans ? 'Creating…' : 'Create starter plans'}</span>
                  </button>
                </div>
              )}

              {filteredUsers.length === 0 ? (
                <div className="admin-empty">
                  <p>No users match that filter.</p>
                </div>
              ) : (
                <div className="admin-table-wrap">
                  <table className="admin-table">
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th>Spaces</th>
                        <th>Storage</th>
                        <th>Role</th>
                        <th>Plan tier</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredUsers.map((u) => {
                        const spacesPct = usageRatio(u.usage.spacesCount, u.limits.maxSpaces);
                        const storageMb = u.usage.storageBytes / (1024 * 1024);
                        const storagePct = usageRatio(storageMb, u.limits.maxStorageMb);
                        const isBusy = busyUserId === u.id;
                        const isSelf = currentUserId === u.id;

                        return (
                          <tr key={u.id} className={isBusy ? 'is-busy' : undefined}>
                            <td>
                              <div className="admin-user-cell">
                                {u.avatarUrl ? (
                                  <img
                                    src={u.avatarUrl}
                                    alt={u.name}
                                    className="admin-user-avatar"
                                    referrerPolicy="no-referrer"
                                  />
                                ) : (
                                  <span className="admin-user-initial" aria-hidden="true">
                                    {(u.name[0] || u.email[0] || 'U').toUpperCase()}
                                  </span>
                                )}
                                <div className="admin-user-meta">
                                  <div className="admin-user-name-row">
                                    <strong>{u.name}</strong>
                                    {isSelf && <span className="admin-chip">You</span>}
                                    {u.isPrimaryOwner && (
                                      <span className="admin-chip admin-chip--owner">
                                        <Crown size={11} />
                                        Owner
                                      </span>
                                    )}
                                    {u.isTestAccount && (
                                      <span
                                        className="admin-chip admin-chip--test"
                                        title="Hard-capped test account: tight rate limits and resource ceilings stay locked even on an Unlimited plan"
                                      >
                                        Test cap
                                      </span>
                                    )}
                                  </div>
                                  <span className="admin-user-email">{u.email}</span>
                                  <span className="admin-user-sub">
                                    {u.hasGoogle ? 'Google' : 'Email'}
                                    {u.createdAt ? ` · Joined ${formatDate(u.createdAt)}` : ''}
                                  </span>
                                </div>
                              </div>
                            </td>

                            <td>
                              <div className="admin-meter">
                                <div className="admin-meter__row">
                                  <strong>{u.usage.spacesCount}</strong>
                                  <span>/ {formatCountCap(u.limits.maxSpaces)}</span>
                                </div>
                                {u.limits.maxSpaces !== null && (
                                  <div className="admin-meter__track" aria-hidden="true">
                                    <span
                                      className={`admin-meter__fill ${spacesPct >= 0.9 ? 'is-high' : ''}`}
                                      style={{ width: `${Math.round(spacesPct * 100)}%` }}
                                    />
                                  </div>
                                )}
                                <span className="admin-meter__sub">
                                  {u.usage.notesCount} notes · {u.usage.canvasItemsCount} cards
                                </span>
                              </div>
                            </td>

                            <td>
                              <div className="admin-meter">
                                <div className="admin-meter__row">
                                  <strong>{formatBytes(u.usage.storageBytes)}</strong>
                                  <span>/ {formatStorageCap(u.limits.maxStorageMb)}</span>
                                </div>
                                {u.limits.maxStorageMb !== null && (
                                  <div className="admin-meter__track" aria-hidden="true">
                                    <span
                                      className={`admin-meter__fill ${storagePct >= 0.9 ? 'is-high' : ''}`}
                                      style={{ width: `${Math.round(storagePct * 100)}%` }}
                                    />
                                  </div>
                                )}
                                <span className="admin-meter__sub">
                                  {u.usage.filesCount} / {formatCountCap(u.limits.maxFiles)} photos
                                </span>
                              </div>
                            </td>

                            <td>
                              {u.isPrimaryOwner ? (
                                <div className="admin-role-locked" title="Primary owner cannot be demoted">
                                  <Lock size={13} />
                                  <span>Admin</span>
                                </div>
                              ) : u.isTestAccount ? (
                                <div
                                  className="admin-role-locked admin-role-locked--test"
                                  title="Restricted test accounts cannot be promoted to admin"
                                >
                                  <Lock size={13} />
                                  <span>User</span>
                                </div>
                              ) : (
                                <StudioSelect
                                  className={`admin-select admin-select--role ${u.role === 'admin' ? 'is-admin' : ''}`}
                                  aria-label={`Role for ${u.email}`}
                                  value={u.role}
                                  disabled={isBusy}
                                  onChange={(next) => {
                                    const nextRole = next as UserRole;
                                    if (nextRole !== u.role) {
                                      setPendingRoleChange({ user: u, nextRole });
                                    }
                                  }}
                                  options={[{ value: 'user', label: 'User' }, { value: 'admin', label: 'Admin' }]}
                                />
                              )}
                            </td>

                            <td>
                              {overview.plans.length === 0 ? (
                                <span className="admin-plan-pill admin-plan-pill--cobalt">
                                  Free (built-in)
                                </span>
                              ) : (
                                <StudioSelect
                                  className={`admin-select admin-select--plan accent-border--${u.effectivePlanAccent}`}
                                  aria-label={`Plan for ${u.email}`}
                                  value={u.planId ?? '__default__'}
                                  disabled={isBusy}
                                  onChange={(next) => void handlePlanAssignment(u, next)}
                                  options={[
                                    { value: '__default__', label: 'Default (' + (overview.plans.find(p => p.isDefault)?.name ?? 'Free') + ')' },
                                    ...overview.plans.map(p => ({
                                      value: p.id,
                                      label: p.name + ' (' + formatCountCap(p.maxSpaces) + ' sp · ' + formatStorageCap(p.maxStorageMb) + ')',
                                    })),
                                  ]}
                                />
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* PLANS TAB */}
          {tab === 'plans' && (
            <section className="admin-panel" aria-label="Plans and tier limits">
              <div className="admin-toolbar">
                <div className="admin-plans-intro">
                  <h2>Custom tiers &amp; limits</h2>
                  <p>
                    Create or rename tiers (like Bronze, Silver, Gold), set space and storage
                    caps, attach future add-ons, and choose which tiers are ready for the landing
                    page.
                  </p>
                </div>
                <div className="admin-toolbar__actions">
                  {overview.plans.length === 0 && (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={handleSeedStarterPlans}
                      disabled={seedingPlans}
                    >
                      <Sparkles size={15} />
                      <span>{seedingPlans ? 'Creating…' : 'Seed starter tiers'}</span>
                    </button>
                  )}
                  <button type="button" className="btn btn--primary" onClick={openNewPlan}>
                    <Plus size={15} />
                    <span>New plan</span>
                  </button>
                </div>
              </div>

              {overview.plans.length === 0 ? (
                <div className="admin-empty admin-empty--plans">
                  <h3>No plans configured yet</h3>
                  <p>
                    Start with our preset Free, Bronze, Silver, and Gold tiers (you can rename or
                    customize everything), or create a plan from scratch.
                  </p>
                  <div className="admin-empty__actions">
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={handleSeedStarterPlans}
                      disabled={seedingPlans}
                    >
                      <Sparkles size={15} />
                      <span>{seedingPlans ? 'Creating…' : 'Create starter plans'}</span>
                    </button>
                    <button type="button" className="btn btn--secondary" onClick={openNewPlan}>
                      <Plus size={15} />
                      <span>Create from scratch</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="plan-grid">
                  {overview.plans.map((plan, index) => {
                    const isBusy = busyPlanId === plan.id;
                    return (
                      <article
                        key={plan.id}
                        className={`plan-card plan-card--${plan.accent} ${isBusy ? 'is-busy' : ''}`}
                      >
                        <div className="plan-card__top">
                          <div className="plan-card__badges">
                            {plan.isDefault && (
                              <span className="plan-badge plan-badge--default">
                                <Star size={11} />
                                Default
                              </span>
                            )}
                            {plan.isHighlighted && (
                              <span className="plan-badge plan-badge--highlight">
                                Highlighted
                              </span>
                            )}
                            <span className="plan-badge plan-badge--users">
                              {plan.userCount} {plan.userCount === 1 ? 'user' : 'users'}
                            </span>
                          </div>

                          <div className="plan-card__reorder">
                            <button
                              type="button"
                              className="icon-btn"
                              title="Move earlier"
                              aria-label={`Move ${plan.name} earlier`}
                              disabled={index === 0 || isBusy}
                              onClick={() => void handleReorder(plan, 'up')}
                            >
                              <ChevronLeft size={15} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Move later"
                              aria-label={`Move ${plan.name} later`}
                              disabled={index === overview.plans.length - 1 || isBusy}
                              onClick={() => void handleReorder(plan, 'down')}
                            >
                              <ChevronRight size={15} />
                            </button>
                          </div>
                        </div>

                        <div className="plan-card__title">
                          <div>
                            <h3>{plan.name}</h3>
                            <span className="plan-card__slug">/{plan.slug}</span>
                          </div>
                          <strong className="plan-card__price">
                            {formatPlanPrice(plan.priceMonthly, plan.currency, plan.billingPeriod)}
                          </strong>
                        </div>

                        {plan.description && (
                          <p className="plan-card__desc">{plan.description}</p>
                        )}

                        {/* Prominent Show on Landing Page Toggle Button */}
                        <button
                          type="button"
                          className={`landing-toggle-btn ${plan.showOnLanding ? 'is-shown' : ''}`}
                          aria-pressed={plan.showOnLanding}
                          disabled={isBusy}
                          onClick={() => void handleToggleLanding(plan)}
                        >
                          {plan.showOnLanding ? <Eye size={14} /> : <EyeOff size={14} />}
                          <span>
                            {plan.showOnLanding
                              ? 'Shown on landing page'
                              : 'Hidden from landing page'}
                          </span>
                          <span className="landing-toggle-btn__pill" aria-hidden="true">
                            {plan.showOnLanding ? 'ON' : 'OFF'}
                          </span>
                        </button>

                        {/* Core Quotas */}
                        <dl className="plan-limits-grid">
                          <div>
                            <dt>Spaces</dt>
                            <dd>{formatCountCap(plan.maxSpaces)}</dd>
                          </div>
                          <div>
                            <dt>Storage</dt>
                            <dd>{formatStorageCap(plan.maxStorageMb)}</dd>
                          </div>
                          <div>
                            <dt>Photos</dt>
                            <dd>{formatCountCap(plan.maxFiles)}</dd>
                          </div>
                          <div>
                            <dt>Per photo</dt>
                            <dd>{plan.maxFileSizeKb} KB</dd>
                          </div>
                          <div>
                            <dt>Designs</dt>
                            <dd>{formatCountCap(plan.maxDesigns ?? 25)}</dd>
                          </div>
                          <div>
                            <dt>Design systems</dt>
                            <dd>{formatCountCap(plan.maxDesignSystems ?? 1)}</dd>
                          </div>
                          <div>
                            <dt>Bear AI / mo</dt>
                            <dd>{formatCountCap(plan.aiMessagesPerMonth ?? 40)}</dd>
                          </div>
                          <div>
                            <dt>Bear edits / day</dt>
                            <dd>{formatCountCap(plan.aiChangesPerDay ?? null)}</dd>
                          </div>
                        </dl>

                        {/* Display features */}
                        {plan.features.length > 0 && (
                          <ul className="plan-feature-list">
                            {plan.features.map((feat, i) => (
                              <li key={i}>{feat}</li>
                            ))}
                          </ul>
                        )}

                        {/* Future add-on keys */}
                        {plan.addons.length > 0 && (
                          <div className="plan-addons-row" aria-label="Included add-ons">
                            {plan.addons.map((key) => (
                              <span key={key} className="plan-addon-chip">
                                {key}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Actions */}
                        <div className="plan-card__actions">
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() => openEditPlan(plan, false)}
                          >
                            <Pencil size={13} />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            title="Duplicate tier"
                            onClick={() => openEditPlan(plan, true)}
                          >
                            <Copy size={13} />
                            <span>Duplicate</span>
                          </button>
                          {!plan.isDefault && (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              disabled={isBusy}
                              onClick={() => void handleSetDefault(plan)}
                            >
                              <Star size={13} />
                              <span>Set default</span>
                            </button>
                          )}
                          {!plan.isDefault && (
                            <button
                              type="button"
                              className="icon-btn icon-btn--danger plan-card__delete"
                              title={`Delete ${plan.name}`}
                              aria-label={`Delete ${plan.name}`}
                              disabled={isBusy}
                              onClick={() => setPlanToDelete(plan)}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* AI Usage & Per-Feature Controls Tab */}
          {tab === 'ai' && (
            <section className="admin-panel" aria-label="AI usage and controls">
              <div className="admin-panel__head">
                <div>
                  <h2>AI Controls &amp; Usage ({aiUsage?.monthKey ?? 'This month'})</h2>
                  <p className="admin-panel__sub">
                    Turn individual AI features ON or OFF globally, and track whole-app and per-person token usage.
                  </p>
                </div>
              </div>

              {!aiUsage ? (
                <p className="muted-hint">Loading AI usage…</p>
              ) : (
                <>
                  {/* Per-feature admin toggles */}
                  <div className="admin-ai-switches">
                    {(
                      [
                        {
                          key: 'master' as const,
                          title: 'Master AI switch (All features)',
                          desc: 'Kill-switch for every AI feature across the entire app.',
                          on: aiUsage.features.master,
                        },
                        {
                          key: 'recap' as const,
                          title: 'Weekly AI Recap (Home)',
                          desc: `Monthly cap: ${aiUsage.caps.recapUserMonth}/user, ${aiUsage.caps.recapGlobalMonth} total.`,
                          on: aiUsage.features.recap,
                        },
                        {
                          key: 'find' as const,
                          title: 'AI in Find or Add (Ctrl+K)',
                          desc: 'Search thoughts & draft short paragraphs from Quick Find.',
                          on: aiUsage.features.find,
                        },
                        {
                          key: 'chat' as const,
                          title: 'Ask the Bear chatbot',
                          desc: `Guarded thinking chat (no code generation). Cap: ${aiUsage.caps.interactiveUserMonth}/user/mo.`,
                          on: aiUsage.features.chat,
                        },
                        {
                          key: 'recall' as const,
                          title: 'Recall questions (Home)',
                          desc: 'Makes a few questions a day from each user’s own notes. Cap: 2/day, 30/user/mo, 300 total.',
                          on: aiUsage.features.recall ?? true,
                        },
                      ] as const
                    ).map((item) => (
                      <div key={item.key} className="settings-toggle-row admin-ai-switch-card">
                        <div className="settings-toggle-copy">
                          <strong>{item.title}</strong>
                          <span>{item.desc}</span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={item.on}
                          disabled={busyAiFeature === item.key}
                          className={`ai-switch-btn ${item.on ? 'is-on' : ''}`}
                          onClick={async () => {
                            setBusyAiFeature(item.key);
                            try {
                              await setFeatureAiMut({
                                sessionToken,
                                feature: item.key,
                                enabled: !item.on,
                              });
                              onToast(`${item.title}: ${!item.on ? 'ON' : 'OFF'}`);
                            } catch (err) {
                              onToast(friendlyError(err));
                            } finally {
                              setBusyAiFeature(null);
                            }
                          }}
                        >
                          <span>{item.on ? 'ON' : 'OFF'}</span>
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Whole-app usage totals */}
                  <div className="admin-ai-totals">
                    <div className="admin-ai-metric">
                      <span>This month calls</span>
                      <strong>{aiUsage.totals.monthCalls.toLocaleString()}</strong>
                      <small>
                        Recap {aiUsage.totals.monthByFeature.recap} · Find {aiUsage.totals.monthByFeature.find} · Bear{' '}
                        {aiUsage.totals.monthByFeature.bear_chat} · Recall {aiUsage.totals.monthByFeature.recall ?? 0}
                      </small>
                    </div>
                    <div className="admin-ai-metric">
                      <span>This month tokens</span>
                      <strong>{aiUsage.totals.monthTokens.toLocaleString()}</strong>
                      <small>
                        In {aiUsage.totals.monthPromptTokens.toLocaleString()} · Out{' '}
                        {aiUsage.totals.monthOutputTokens.toLocaleString()}
                      </small>
                    </div>
                    <div className="admin-ai-metric">
                      <span>All-time usage</span>
                      <strong>{aiUsage.totals.allTimeTokens.toLocaleString()} tokens</strong>
                      <small>{aiUsage.totals.allTimeCalls.toLocaleString()} total calls</small>
                    </div>
                    <div className="admin-ai-metric">
                      <span>Guardrail blocks</span>
                      <strong>{aiUsage.totals.monthBlocked} this month</strong>
                      <small>{aiUsage.totals.allTimeBlocked} all-time (0 tokens spent)</small>
                    </div>
                  </div>

                  {/* App-wide monthly safety budgets (live editable) */}
                  <div className="admin-ai-budgets">
                    <div className="admin-ai-budgets__head">
                      <div>
                        <h3>App-wide monthly safety budgets ({aiUsage.monthKey})</h3>
                        <p className="muted-hint">
                          Shared circuit-breaker across all users. Per-user limits are configured on each tier in{' '}
                          <strong>Plans &amp; limits</strong> or overridden per person below.
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn btn--ghost btn--danger btn--sm"
                        onClick={() => setConfirmGlobalReset(true)}
                      >
                        <RotateCcw size={13} />
                        <span>Reset global counters</span>
                      </button>
                    </div>
                    <form
                      className="admin-ai-budgets__form"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const chatVal = Number((budgetDraft?.chat ?? String(aiUsage.caps.interactiveGlobalMonth)).trim());
                        const recapVal = Number((budgetDraft?.recap ?? String(aiUsage.caps.recapGlobalMonth)).trim());
                        const recallVal = Number((budgetDraft?.recall ?? String(aiUsage.caps.recallGlobalMonth ?? 300)).trim());
                        setSavingBudgets(true);
                        try {
                          await setGlobalAiBudgetsMut({
                            sessionToken,
                            chatGlobalMonth: chatVal,
                            recapGlobalMonth: recapVal,
                            recallGlobalMonth: recallVal,
                          });
                          setBudgetDraft(null);
                          onToast('Saved app-wide AI budgets.');
                        } catch (err) {
                          onToast(friendlyError(err, 'Could not update AI budgets.'));
                        } finally {
                          setSavingBudgets(false);
                        }
                      }}
                    >
                      <label className="plan-field">
                        <span>
                          Bear Chat / Find ({aiUsage.globalCounters?.chat ?? 0} used)
                        </span>
                        <input
                          type="number"
                          min="10"
                          max="1000000"
                          value={budgetDraft?.chat ?? String(aiUsage.caps.interactiveGlobalMonth)}
                          onChange={(e) =>
                            setBudgetDraft({
                              chat: e.target.value,
                              recap: budgetDraft?.recap ?? String(aiUsage.caps.recapGlobalMonth),
                              recall: budgetDraft?.recall ?? String(aiUsage.caps.recallGlobalMonth ?? 300),
                            })
                          }
                        />
                      </label>
                      <label className="plan-field">
                        <span>
                          Weekly Recaps ({aiUsage.globalCounters?.recap ?? 0} used)
                        </span>
                        <input
                          type="number"
                          min="10"
                          max="1000000"
                          value={budgetDraft?.recap ?? String(aiUsage.caps.recapGlobalMonth)}
                          onChange={(e) =>
                            setBudgetDraft({
                              chat: budgetDraft?.chat ?? String(aiUsage.caps.interactiveGlobalMonth),
                              recap: e.target.value,
                              recall: budgetDraft?.recall ?? String(aiUsage.caps.recallGlobalMonth ?? 300),
                            })
                          }
                        />
                      </label>
                      <label className="plan-field">
                        <span>
                          Recall Generations ({aiUsage.globalCounters?.recall ?? 0} used)
                        </span>
                        <input
                          type="number"
                          min="10"
                          max="1000000"
                          value={budgetDraft?.recall ?? String(aiUsage.caps.recallGlobalMonth ?? 300)}
                          onChange={(e) =>
                            setBudgetDraft({
                              chat: budgetDraft?.chat ?? String(aiUsage.caps.interactiveGlobalMonth),
                              recap: budgetDraft?.recap ?? String(aiUsage.caps.recapGlobalMonth),
                              recall: e.target.value,
                            })
                          }
                        />
                      </label>
                      <div className="admin-ai-budgets__submit">
                        <button
                          type="submit"
                          className="btn btn--primary btn--sm"
                          disabled={savingBudgets || !budgetDraft}
                        >
                          {savingBudgets ? 'Saving…' : 'Save budgets'}
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Per-person breakdown & limit controls table */}
                  <div className="admin-table-wrap">
                    <table className="admin-table">
                      <thead>
                        <tr>
                          <th>Person</th>
                          <th>Plan &amp; Quota ({aiUsage.monthKey})</th>
                          <th>This month</th>
                          <th>Features (R / F / B / Q)</th>
                          <th>All-time tokens</th>
                          <th>Controls</th>
                        </tr>
                      </thead>
                      <tbody>
                        {aiUsage.perUser.map((u) => {
                          const chatUsed = u.chatUsed ?? 0;
                          const chatLimit = u.chatLimit;
                          const isBusy = busyAiUserId === u.userId;
                          const isFormer = u.name === 'Former user';
                          return (
                            <tr key={u.userId} className={isBusy ? 'is-busy' : undefined}>
                              <td>
                                <strong>{u.name}</strong>
                                <div className="muted-hint">{u.email}</div>
                                <span className={`admin-pill ${u.aiEnabled ? 'is-on' : ''}`}>
                                  AI {u.aiEnabled ? 'ON' : 'OFF'}
                                </span>
                                {u.isTestAccount && (
                                  <span className="admin-chip admin-chip--test" style={{ marginLeft: 6 }}>
                                    Test cap
                                  </span>
                                )}
                              </td>
                              <td>
                                <strong>
                                  {chatUsed} / {chatLimit === null || chatLimit === undefined ? '∞' : chatLimit}
                                </strong>
                                <div className="muted-hint">
                                  {u.planName ?? 'Free'}
                                  {(u.chatBonus ?? 0) > 0 ? ` · +${u.chatBonus} bonus` : ''}
                                  {u.hasOverride ? ' · Custom' : ''}
                                </div>
                                {u.dailyLimit !== null && u.dailyLimit !== undefined && (
                                  <div className="muted-hint">
                                    Daily edits: {u.dailyUsed ?? 0}/{u.dailyLimit}
                                  </div>
                                )}
                              </td>
                              <td>
                                <strong>{u.monthCalls} calls</strong>
                                <div className="muted-hint">{u.monthTokens.toLocaleString()} tokens</div>
                                {u.blockedCount > 0 && (
                                  <div className="muted-hint">{u.blockedCount} blocked</div>
                                )}
                              </td>
                              <td>
                                {u.byFeature.recap} / {u.byFeature.find} / {u.byFeature.bear_chat} / {u.byFeature.recall ?? 0}
                              </td>
                              <td>
                                <div>{u.allTimeTokens.toLocaleString()}</div>
                                <div className="muted-hint">
                                  {u.lastUsedAt
                                    ? new Date(u.lastUsedAt).toLocaleDateString(undefined, {
                                        month: 'short',
                                        day: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })
                                    : 'Never'}
                                </div>
                              </td>
                              <td>
                                {!isFormer && (
                                  <div className="admin-ai-row-actions">
                                    <button
                                      type="button"
                                      className="btn btn--secondary btn--sm"
                                      disabled={isBusy}
                                      title="Reset this user's AI counters to 0"
                                      onClick={() =>
                                        setPendingUserReset({
                                          userId: u.userId,
                                          name: u.name,
                                          email: u.email,
                                          chatUsed,
                                        })
                                      }
                                    >
                                      <RotateCcw size={12} />
                                      <span>Reset</span>
                                    </button>
                                    {!u.isTestAccount && (
                                      <>
                                        <button
                                          type="button"
                                          className="btn btn--ghost btn--sm"
                                          disabled={isBusy}
                                          title="Grant +50 extra Bear AI messages for this month"
                                          onClick={async () => {
                                            setBusyAiUserId(u.userId);
                                            try {
                                              await setUserAiOverrideMut({
                                                sessionToken,
                                                targetUserId: u.userId,
                                                addBonusMessages: 50,
                                              });
                                              onToast(`Granted +50 Bear AI messages to ${u.name} for ${aiUsage.monthKey}.`);
                                            } catch (err) {
                                              onToast(friendlyError(err, 'Could not grant bonus messages.'));
                                            } finally {
                                              setBusyAiUserId(null);
                                            }
                                          }}
                                        >
                                          +50
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn--ghost btn--sm"
                                          disabled={isBusy}
                                          title="Set custom monthly/daily AI limit for this user"
                                          onClick={() =>
                                            setOverrideModal({
                                              userId: u.userId,
                                              name: u.name,
                                              email: u.email,
                                              messages:
                                                u.overrideMessages !== undefined
                                                  ? u.overrideMessages === null
                                                    ? '200'
                                                    : String(u.overrideMessages)
                                                  : u.chatLimit === null || u.chatLimit === undefined
                                                    ? '200'
                                                    : String(u.chatLimit),
                                              unlimitedMessages: u.overrideMessages === null || (u.overrideMessages === undefined && u.chatLimit === null),
                                              daily:
                                                u.overrideDaily !== undefined
                                                  ? u.overrideDaily === null
                                                    ? '100'
                                                    : String(u.overrideDaily)
                                                  : u.dailyLimit === null || u.dailyLimit === undefined
                                                    ? '100'
                                                    : String(u.dailyLimit),
                                              unlimitedDaily: u.overrideDaily === null || (u.overrideDaily === undefined && u.dailyLimit === null),
                                              maxDesigns:
                                                u.overrideMaxDesigns !== undefined
                                                  ? u.overrideMaxDesigns === null
                                                    ? '100'
                                                    : String(u.overrideMaxDesigns)
                                                  : u.designLimit === null || u.designLimit === undefined
                                                    ? '100'
                                                    : String(u.designLimit),
                                              unlimitedDesigns: u.overrideMaxDesigns === null || (u.overrideMaxDesigns === undefined && u.designLimit === null),
                                              hasOverride: Boolean(u.hasOverride),
                                            })
                                          }
                                        >
                                          <SlidersHorizontal size={12} />
                                          <span>Cap</span>
                                        </button>
                                      </>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Recent Admin Activity */}
                  {aiUsage.auditLogs && aiUsage.auditLogs.length > 0 && (
                    <div className="admin-audit-box">
                      <h3>Recent admin activity</h3>
                      <ul className="admin-audit-list">
                        {aiUsage.auditLogs.slice(0, 12).map((log) => (
                          <li key={log.id}>
                            <span>{log.summary}</span>
                            <small>
                              {log.actorEmail} ·{' '}
                              {new Date(log.createdAt).toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </small>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      )}

      {/* Role change confirmation */}
      {pendingRoleChange && (
        <ConfirmDialog
          title={
            pendingRoleChange.nextRole === 'admin'
              ? `Make ${pendingRoleChange.user.name} an admin?`
              : `Remove admin access from ${pendingRoleChange.user.name}?`
          }
          action={pendingRoleChange.nextRole === 'admin' ? 'Grant admin' : 'Make user'}
          onConfirm={() => void handleConfirmRoleChange()}
          onClose={() => setPendingRoleChange(null)}
        >
          {pendingRoleChange.nextRole === 'admin'
            ? `Admins can view all accounts, change user roles, and edit plan limits across beRuang.`
            : `${pendingRoleChange.user.email} will no longer be able to open the Admin Console.`}
        </ConfirmDialog>
      )}

      {/* Plan deletion confirmation */}
      {planToDelete && (
        <ConfirmDialog
          title={`Delete the “${planToDelete.name}” plan?`}
          action="Delete plan"
          onConfirm={() => void handleDeletePlan()}
          onClose={() => setPlanToDelete(null)}
        >
          {planToDelete.userCount > 0
            ? `${planToDelete.userCount} ${planToDelete.userCount === 1 ? 'user is' : 'users are'} currently on this plan and will be moved back to the default plan.`
            : 'No users are currently assigned to this plan.'}
        </ConfirmDialog>
      )}

      {/* Single-user AI counter reset confirmation */}
      {pendingUserReset && (
        <ConfirmDialog
          title={`Reset Bear AI counters for ${pendingUserReset.name}?`}
          action="Reset counters"
          onConfirm={async () => {
            const target = pendingUserReset;
            setPendingUserReset(null);
            setBusyAiUserId(target.userId);
            try {
              const res = (await resetUserAiCountersMut({
                sessionToken,
                targetUserId: target.userId,
              })) as { deletedCount: number };
              onToast(`Reset AI counters for ${target.email} (${res.deletedCount} cleared).`);
            } catch (err) {
              onToast(friendlyError(err, 'Could not reset AI counters.'));
            } finally {
              setBusyAiUserId(null);
            }
          }}
          onClose={() => setPendingUserReset(null)}
        >
          Clears only {pendingUserReset.email}’s Bear AI, Recap, daily edit, and Recall counters (currently {pendingUserReset.chatUsed} chat uses this month). Other users and the studio-wide budget stay untouched.
        </ConfirmDialog>
      )}

      {/* Global AI counter reset confirmation */}
      {confirmGlobalReset && (
        <ConfirmDialog
          title="Reset studio-wide monthly AI counters?"
          action="Reset global counters"
          onConfirm={async () => {
            setConfirmGlobalReset(false);
            try {
              const res = (await resetGlobalAiCountersMut({ sessionToken })) as { deletedCount: number };
              onToast(`Cleared ${res.deletedCount} global AI counter(s) for this month.`);
            } catch (err) {
              onToast(friendlyError(err, 'Could not reset global counters.'));
            }
          }}
          onClose={() => setConfirmGlobalReset(false)}
        >
          Resets the shared app-wide Chat, Recap, and Recall counters back to 0 for everyone this month. Personal user counters stay unchanged.
        </ConfirmDialog>
      )}

      {/* Custom per-user AI cap dialog */}
      <StudioDialog
        open={!!overrideModal}
        className="plan-editor-dialog"
        aria-label="Custom AI limits"
        onCancel={(e) => {
          e.preventDefault();
          if (!savingOverride) setOverrideModal(null);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget && !savingOverride) setOverrideModal(null);
        }}
      >
        {overrideModal && (
          <form
            className="plan-editor"
            onSubmit={async (e) => {
              e.preventDefault();
              setSavingOverride(true);
              try {
                const msgCap = parseLimitField(
                  overrideModal.messages,
                  overrideModal.unlimitedMessages,
                  'Monthly Bear AI messages',
                  0
                );
                const dailyCap = parseLimitField(
                  overrideModal.daily,
                  overrideModal.unlimitedDaily,
                  'Daily Bear changes',
                  0
                );
                const designCap = parseLimitField(
                  overrideModal.maxDesigns,
                  overrideModal.unlimitedDesigns,
                  'Max designs',
                  0
                );
                await setUserAiOverrideMut({
                  sessionToken,
                  targetUserId: overrideModal.userId,
                  aiMessagesPerMonth: msgCap,
                  aiChangesPerDay: dailyCap,
                  maxDesigns: designCap,
                });
                onToast(`Saved custom limits for ${overrideModal.name}.`);
                setOverrideModal(null);
              } catch (err) {
                onToast(friendlyError(err, 'Could not save override.'));
              } finally {
                setSavingOverride(false);
              }
            }}
          >
            <header className="plan-editor__head">
              <div>
                <h2>Custom AI limits — {overrideModal.name}</h2>
                <p>{overrideModal.email}</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => !savingOverride && setOverrideModal(null)}
              >
                <X size={18} />
              </button>
            </header>
            <div className="plan-editor__scroll">
              <div className="plan-limit-inputs">
                <div className="plan-limit-box">
                  <div className="plan-limit-box__head">
                    <label htmlFor="ov-ai-msg">Bear AI messages / month</label>
                    <label className="plan-unlimited-check">
                      <input
                        type="checkbox"
                        checked={overrideModal.unlimitedMessages}
                        onChange={(e) =>
                          setOverrideModal({ ...overrideModal, unlimitedMessages: e.target.checked })
                        }
                      />
                      <span>Unlimited</span>
                    </label>
                  </div>
                  <input
                    id="ov-ai-msg"
                    type="number"
                    min="0"
                    max="100000"
                    disabled={overrideModal.unlimitedMessages}
                    value={overrideModal.messages}
                    onChange={(e) => setOverrideModal({ ...overrideModal, messages: e.target.value })}
                  />
                </div>
                <div className="plan-limit-box">
                  <div className="plan-limit-box__head">
                    <label htmlFor="ov-ai-daily">Bear changes / day</label>
                    <label className="plan-unlimited-check">
                      <input
                        type="checkbox"
                        checked={overrideModal.unlimitedDaily}
                        onChange={(e) =>
                          setOverrideModal({ ...overrideModal, unlimitedDaily: e.target.checked })
                        }
                      />
                      <span>Unlimited</span>
                    </label>
                  </div>
                  <input
                    id="ov-ai-daily"
                    type="number"
                    min="0"
                    max="10000"
                    disabled={overrideModal.unlimitedDaily}
                    value={overrideModal.daily}
                    onChange={(e) => setOverrideModal({ ...overrideModal, daily: e.target.value })}
                  />
                </div>
                <div className="plan-limit-box">
                  <div className="plan-limit-box__head">
                    <label htmlFor="ov-max-designs">Max designs</label>
                    <label className="plan-unlimited-check">
                      <input
                        type="checkbox"
                        checked={overrideModal.unlimitedDesigns}
                        onChange={(e) =>
                          setOverrideModal({ ...overrideModal, unlimitedDesigns: e.target.checked })
                        }
                      />
                      <span>Unlimited</span>
                    </label>
                  </div>
                  <input
                    id="ov-max-designs"
                    type="number"
                    min="0"
                    max="100000"
                    disabled={overrideModal.unlimitedDesigns}
                    value={overrideModal.maxDesigns}
                    onChange={(e) => setOverrideModal({ ...overrideModal, maxDesigns: e.target.value })}
                  />
                </div>
              </div>
            </div>
            <footer className="plan-editor__foot">
              {overrideModal.hasOverride && (
                <button
                  type="button"
                  className="btn btn--ghost btn--danger"
                  disabled={savingOverride}
                  onClick={async () => {
                    setSavingOverride(true);
                    try {
                      await setUserAiOverrideMut({
                        sessionToken,
                        targetUserId: overrideModal.userId,
                        clear: true,
                      });
                      onToast(`Restored plan defaults for ${overrideModal.name}.`);
                      setOverrideModal(null);
                    } catch (err) {
                      onToast(friendlyError(err, 'Could not clear override.'));
                    } finally {
                      setSavingOverride(false);
                    }
                  }}
                >
                  Use plan default
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost"
                disabled={savingOverride}
                onClick={() => setOverrideModal(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={savingOverride}>
                {savingOverride ? 'Saving…' : 'Save custom limits'}
              </button>
            </footer>
          </form>
        )}
      </StudioDialog>

      {/* Plan Create / Edit Dialog */}
      <StudioDialog open={!!editorForm}
        className="plan-editor-dialog"
        aria-label={editorForm?.planId ? 'Edit plan' : 'Create plan'}
        onCancel={(e) => {
          e.preventDefault();
          if (!savingPlan) setEditorForm(null);
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget && !savingPlan) setEditorForm(null);
        }}
      >
        {editorForm && (
          <form noValidate className="plan-editor" onSubmit={(e) => void handleSavePlan(e)}>
            <header className="plan-editor__head">
              <div>
                <h2>{editorForm.planId ? `Edit ${editorForm.name || 'plan'}` : 'New plan tier'}</h2>
                <p>Customize the name, limits, price, landing visibility, and add-ons.</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close editor"
                onClick={() => !savingPlan && setEditorForm(null)}
              >
                <X size={18} />
              </button>
            </header>

            {editorError && (
              <div className="admin-error-banner" role="alert">
                {editorError}
              </div>
            )}
            <div className="plan-editor__scroll">
              {/* Identity */}
              <div className="plan-editor__section">
                <h3>Identity &amp; pricing</h3>
                <div className="plan-form-grid">
                  <label className="plan-field">
                    <span>Plan name</span>
                    <input
                      type="text"
                      required
                      maxLength={48}
                      placeholder="e.g. Bronze, Silver, Gold"
                      value={editorForm.name}
                      onChange={(e) => {
                        const name = e.target.value;
                        setEditorForm({
                          ...editorForm,
                          name,
                          slug: editorForm.slugTouched ? editorForm.slug : slugifyPlanName(name),
                        });
                      }}
                    />
                  </label>

                  <label className="plan-field">
                    <span>Slug</span>
                    <input
                      type="text"
                      required
                      maxLength={40}
                      placeholder="e.g. gold"
                      value={editorForm.slug}
                      onChange={(e) =>
                        setEditorForm({
                          ...editorForm,
                          slug: e.target.value,
                          slugTouched: true,
                        })
                      }
                    />
                  </label>

                  <label className="plan-field plan-field--full">
                    <span>Short description</span>
                    <input
                      type="text"
                      maxLength={240}
                      placeholder="One line describing who this plan is for"
                      value={editorForm.description}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, description: e.target.value })
                      }
                    />
                  </label>

                  <label className="plan-field">
                    <span>Billing period</span>
                    <StudioSelect
                      aria-label="Billing period"
                      value={editorForm.billingPeriod}
                      onChange={(next) => {
                        const period = next as BillingPeriod;
                        setEditorForm({
                          ...editorForm,
                          billingPeriod: period,
                          priceMonthly: period === 'free' ? '0' : editorForm.priceMonthly,
                        });
                      }}
                      options={BILLING_PERIODS.map(bp => ({ value: bp.id, label: bp.label }))}
                    />
                  </label>

                  <label className="plan-field">
                    <span>Price</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      disabled={editorForm.billingPeriod === 'free'}
                      value={editorForm.billingPeriod === 'free' ? '0' : editorForm.priceMonthly}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, priceMonthly: e.target.value })
                      }
                    />
                  </label>

                  <label className="plan-field">
                    <span>Currency</span>
                    <input
                      type="text"
                      maxLength={8}
                      placeholder="USD / IDR"
                      value={editorForm.currency}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, currency: e.target.value.toUpperCase() })
                      }
                    />
                  </label>
                </div>

                <div className="plan-accent-row">
                  <span>Accent color</span>
                  <div className="plan-accent-swatches">
                    {ACCENTS.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        className={`accent-swatch accent-swatch--${a.id} ${
                          editorForm.accent === a.id ? 'is-selected' : ''
                        }`}
                        title={a.label}
                        aria-label={a.label}
                        aria-pressed={editorForm.accent === a.id}
                        onClick={() => setEditorForm({ ...editorForm, accent: a.id })}
                      />
                    ))}
                  </div>
                </div>

                <div className="plan-toggles-row">
                  <label className="plan-toggle">
                    <input
                      type="checkbox"
                      checked={editorForm.showOnLanding}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, showOnLanding: e.target.checked })
                      }
                    />
                    <span>Show on landing page</span>
                  </label>

                  <label className="plan-toggle">
                    <input
                      type="checkbox"
                      checked={editorForm.isDefault}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, isDefault: e.target.checked })
                      }
                    />
                    <span>Default plan for new users</span>
                  </label>

                  <label className="plan-toggle">
                    <input
                      type="checkbox"
                      checked={editorForm.isHighlighted}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, isHighlighted: e.target.checked })
                      }
                    />
                    <span>Highlight as recommended</span>
                  </label>
                </div>
              </div>

              {/* Core Limits */}
              <div className="plan-editor__section">
                <h3>Spaces &amp; storage limits</h3>
                <div className="plan-limit-inputs">
                  <div className="plan-limit-box">
                    <div className="plan-limit-box__head">
                      <label htmlFor="limit-spaces">Max spaces</label>
                      <label className="plan-unlimited-check">
                        <input
                          type="checkbox"
                          checked={editorForm.unlimitedSpaces}
                          onChange={(e) =>
                            setEditorForm({ ...editorForm, unlimitedSpaces: e.target.checked })
                          }
                        />
                        <span>Unlimited</span>
                      </label>
                    </div>
                    <input
                      id="limit-spaces"
                      type="number"
                      min="1"
                      max="10000"
                      disabled={editorForm.unlimitedSpaces}
                      value={editorForm.maxSpaces}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, maxSpaces: e.target.value })
                      }
                    />
                  </div>

                  <div className="plan-limit-box">
                    <div className="plan-limit-box__head">
                      <label htmlFor="limit-storage">Storage cap (MB)</label>
                      <label className="plan-unlimited-check">
                        <input
                          type="checkbox"
                          checked={editorForm.unlimitedStorage}
                          onChange={(e) =>
                            setEditorForm({ ...editorForm, unlimitedStorage: e.target.checked })
                          }
                        />
                        <span>Unlimited</span>
                      </label>
                    </div>
                    <input
                      id="limit-storage"
                      type="number"
                      min="1"
                      max="1000000"
                      disabled={editorForm.unlimitedStorage}
                      value={editorForm.maxStorageMb}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, maxStorageMb: e.target.value })
                      }
                    />
                  </div>

                  <div className="plan-limit-box">
                    <div className="plan-limit-box__head">
                      <label htmlFor="limit-files">Max photos / files</label>
                      <label className="plan-unlimited-check">
                        <input
                          type="checkbox"
                          checked={editorForm.unlimitedFiles}
                          onChange={(e) =>
                            setEditorForm({ ...editorForm, unlimitedFiles: e.target.checked })
                          }
                        />
                        <span>Unlimited</span>
                      </label>
                    </div>
                    <input
                      id="limit-files"
                      type="number"
                      min="1"
                      max="100000"
                      disabled={editorForm.unlimitedFiles}
                      value={editorForm.maxFiles}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, maxFiles: e.target.value })
                      }
                    />
                  </div>

                  <div className="plan-limit-box">
                    <div className="plan-limit-box__head">
                      <label htmlFor="limit-file-kb">Max single photo (KB)</label>
                    </div>
                    <input
                      id="limit-file-kb"
                      type="number"
                      min="64"
                      max="25600"
                      value={editorForm.maxFileSizeKb}
                      onChange={(e) =>
                        setEditorForm({ ...editorForm, maxFileSizeKb: e.target.value })
                      }
                    />
                  </div>
                </div>

                {/* Expandable advanced item limits */}
                <button
                  type="button"
                  className="btn btn--ghost btn--sm plan-advanced-toggle"
                  onClick={() => setShowAdvancedLimits((v) => !v)}
                >
                  <SlidersHorizontal size={13} />
                  <span>
                    {showAdvancedLimits
                      ? 'Hide item limits (notes, tasks, cards…)'
                      : 'Tune item limits (notes, tasks, cards, drawings…)'}
                  </span>
                </button>

                {showAdvancedLimits && (
                  <div className="plan-limit-inputs plan-limit-inputs--advanced">
                    {(
                      [
                        ['Notes', 'maxNotes', 'unlimitedNotes'],
                        ['Tasks', 'maxTodos', 'unlimitedTodos'],
                        ['Canvas cards', 'maxCanvasItems', 'unlimitedCanvasItems'],
                        ['Drawings', 'maxDrawings', 'unlimitedDrawings'],
                        ['Quotes', 'maxCommonplace', 'unlimitedCommonplace'],
                        ['Connections', 'maxConnections', 'unlimitedConnections'],
                      ] as const
                    ).map(([label, valKey, unlimKey]) => (
                      <div key={valKey} className="plan-limit-box">
                        <div className="plan-limit-box__head">
                          <label htmlFor={`limit-${valKey}`}>{label}</label>
                          <label className="plan-unlimited-check">
                            <input
                              type="checkbox"
                              checked={editorForm[unlimKey]}
                              onChange={(e) =>
                                setEditorForm({ ...editorForm, [unlimKey]: e.target.checked })
                              }
                            />
                            <span>Unlimited</span>
                          </label>
                        </div>
                        <input
                          id={`limit-${valKey}`}
                          type="number"
                          min="1"
                          max="100000"
                          disabled={editorForm[unlimKey]}
                          value={editorForm[valKey]}
                          onChange={(e) =>
                            setEditorForm({ ...editorForm, [valKey]: e.target.value })
                          }
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Design Editor & Design System Limits */}
              <div className="plan-editor__section">
                <h3>Design Editor &amp; Design System limits</h3>
                <div className="plan-limit-inputs">
                  {(
                    [
                      ['Max designs', 'maxDesigns', 'unlimitedDesigns', 0, 100000],
                      ['Design systems', 'maxDesignSystems', 'unlimitedDesignSystems', 0, 10000],
                      ['Tokens / space', 'maxDesignTokens', 'unlimitedDesignTokens', 0, 100000],
                      ['Library components / space', 'maxLibraryComponents', 'unlimitedLibraryComponents', 0, 100000],
                    ] as const
                  ).map(([label, valKey, unlimKey, minVal, maxVal]) => (
                    <div key={valKey} className="plan-limit-box">
                      <div className="plan-limit-box__head">
                        <label htmlFor={`limit-${valKey}`}>{label}</label>
                        <label className="plan-unlimited-check">
                          <input
                            type="checkbox"
                            checked={editorForm[unlimKey]}
                            onChange={(e) =>
                              setEditorForm({ ...editorForm, [unlimKey]: e.target.checked })
                            }
                          />
                          <span>Unlimited</span>
                        </label>
                      </div>
                      <input
                        id={`limit-${valKey}`}
                        type="number"
                        min={minVal}
                        max={maxVal}
                        disabled={editorForm[unlimKey]}
                        value={editorForm[valKey]}
                        onChange={(e) =>
                          setEditorForm({ ...editorForm, [valKey]: e.target.value })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Bear AI & Recall Limits */}
              <div className="plan-editor__section">
                <h3>Bear AI &amp; Recall limits</h3>
                <p className="plan-section-hint">
                  Applies immediately to every user on this plan (restricted test accounts remain hard-capped).
                </p>
                <div className="plan-limit-inputs">
                  {(
                    [
                      ['Bear AI messages / mo', 'aiMessagesPerMonth', 'unlimitedAiMessages', 0, 100000],
                      ['Bear changes / day', 'aiChangesPerDay', 'unlimitedAiChanges', 0, 10000],
                      ['Weekly recaps / mo', 'aiRecapsPerMonth', 'unlimitedAiRecaps', 0, 10000],
                      ['Recall reviews / day', 'recallReviewsPerDay', 'unlimitedRecallReviews', 1, 1000],
                      ['Recall gens / day', 'recallGenPerDay', 'unlimitedRecallGenDay', 0, 1000],
                      ['Recall gens / mo', 'recallGenPerMonth', 'unlimitedRecallGenMonth', 0, 10000],
                    ] as const
                  ).map(([label, valKey, unlimKey, minVal, maxVal]) => (
                    <div key={valKey} className="plan-limit-box">
                      <div className="plan-limit-box__head">
                        <label htmlFor={`limit-${valKey}`}>{label}</label>
                        <label className="plan-unlimited-check">
                          <input
                            type="checkbox"
                            checked={editorForm[unlimKey]}
                            onChange={(e) =>
                              setEditorForm({ ...editorForm, [unlimKey]: e.target.checked })
                            }
                          />
                          <span>Unlimited</span>
                        </label>
                      </div>
                      <input
                        id={`limit-${valKey}`}
                        type="number"
                        min={minVal}
                        max={maxVal}
                        disabled={editorForm[unlimKey]}
                        value={editorForm[valKey]}
                        onChange={(e) =>
                          setEditorForm({ ...editorForm, [valKey]: e.target.value })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Display features (for pricing card / landing page) */}
              <div className="plan-editor__section">
                <h3>Plan features (shown on pricing card)</h3>
                <div className="plan-inline-add">
                  <input
                    type="text"
                    maxLength={120}
                    placeholder="Add a feature bullet (e.g. Up to 15 spaces)"
                    value={featureDraft}
                    onChange={(e) => setFeatureDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addFeatureToForm();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={addFeatureToForm}
                  >
                    <Plus size={14} />
                    <span>Add</span>
                  </button>
                </div>
                {editorForm.features.length > 0 && (
                  <ul className="plan-edit-features">
                    {editorForm.features.map((feat, idx) => (
                      <li key={idx}>
                        <span>{feat}</span>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Remove feature ${feat}`}
                          onClick={() =>
                            setEditorForm({
                              ...editorForm,
                              features: editorForm.features.filter((_, i) => i !== idx),
                            })
                          }
                        >
                          <X size={13} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Future feature add-ons */}
              <div className="plan-editor__section">
                <h3>Feature add-ons &amp; entitlements</h3>
                <p className="plan-section-hint">
                  Toggle built-in capabilities or add custom keys for future paid add-ons.
                </p>
                <div className="addon-grid">
                  {BUILTIN_ADDONS.map((addon) => {
                    const active = editorForm.addons.includes(addon.key);
                    return (
                      <button
                        key={addon.key}
                        type="button"
                        className={`addon-option ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => toggleAddonInForm(addon.key)}
                      >
                        <strong>{addon.label}</strong>
                        <span>{addon.hint}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="plan-inline-add">
                  <input
                    type="text"
                    maxLength={40}
                    placeholder="Custom add-on key (e.g. custom_themes, pdf_export)"
                    value={addonDraft}
                    onChange={(e) => setAddonDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomAddonToForm();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={addCustomAddonToForm}
                  >
                    <Plus size={14} />
                    <span>Add key</span>
                  </button>
                </div>

                {editorForm.addons.filter((k) => !BUILTIN_ADDONS.some((b) => b.key === k)).length >
                  0 && (
                  <div className="plan-addons-row">
                    {editorForm.addons
                      .filter((k) => !BUILTIN_ADDONS.some((b) => b.key === k))
                      .map((key) => (
                        <span key={key} className="plan-addon-chip plan-addon-chip--removable">
                          {key}
                          <button
                            type="button"
                            aria-label={`Remove add-on ${key}`}
                            onClick={() => toggleAddonInForm(key)}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                  </div>
                )}
              </div>
            </div>

            <footer className="plan-editor__foot">
              <button
                type="button"
                className="btn btn--ghost"
                disabled={savingPlan}
                onClick={() => setEditorForm(null)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={savingPlan}>
                <span>
                  {savingPlan
                    ? 'Saving…'
                    : editorForm.planId
                      ? 'Save plan changes'
                      : 'Create plan'}
                </span>
              </button>
            </footer>
          </form>
        )}
      </StudioDialog>
    </div>
  );
};
