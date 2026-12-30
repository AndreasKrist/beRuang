/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as adminAccess from "../adminAccess.js";
import type * as adminPermissions from "../adminPermissions.js";
import type * as adminRoles from "../adminRoles.js";
import type * as adminUsers from "../adminUsers.js";
import type * as aiGuard from "../aiGuard.js";
import type * as aiRecap from "../aiRecap.js";
import type * as aiRecapHelpers from "../aiRecapHelpers.js";
import type * as auth from "../auth.js";
import type * as authEmail from "../authEmail.js";
import type * as bear from "../bear.js";
import type * as bearChat from "../bearChat.js";
import type * as bearMatching from "../bearMatching.js";
import type * as bearTools from "../bearTools.js";
import type * as claudeActions from "../claudeActions.js";
import type * as claudeBoard from "../claudeBoard.js";
import type * as claudeChanges from "../claudeChanges.js";
import type * as claudeContext from "../claudeContext.js";
import type * as claudeTasks from "../claudeTasks.js";
import type * as claudeThoughts from "../claudeThoughts.js";
import type * as crons from "../crons.js";
import type * as dayPlans from "../dayPlans.js";
import type * as deletedItems from "../deletedItems.js";
import type * as designAccess from "../designAccess.js";
import type * as designBranches from "../designBranches.js";
import type * as designCovers from "../designCovers.js";
import type * as designExports from "../designExports.js";
import type * as designLive from "../designLive.js";
import type * as designLog from "../designLog.js";
import type * as designs from "../designs.js";
import type * as fontCleanup from "../fontCleanup.js";
import type * as http from "../http.js";
import type * as mail from "../mail.js";
import type * as mcp from "../mcp.js";
import type * as mcpAuth from "../mcpAuth.js";
import type * as mcpData from "../mcpData.js";
import type * as mcpText from "../mcpText.js";
import type * as mcpTools from "../mcpTools.js";
import type * as morningMail from "../morningMail.js";
import type * as noteKinds from "../noteKinds.js";
import type * as oauth from "../oauth.js";
import type * as oauthRules from "../oauthRules.js";
import type * as ownedCounts from "../ownedCounts.js";
import type * as plansHelper from "../plansHelper.js";
import type * as rateLimit from "../rateLimit.js";
import type * as recall from "../recall.js";
import type * as recallHelpers from "../recallHelpers.js";
import type * as sharing from "../sharing.js";
import type * as sharingRules from "../sharingRules.js";
import type * as starterContent from "../starterContent.js";
import type * as stockPhotos from "../stockPhotos.js";
import type * as storageUse from "../storageUse.js";
import type * as taskNotes from "../taskNotes.js";
import type * as workspace from "../workspace.js";
import type * as workspaceRows from "../workspaceRows.js";
import type * as workspaceShape from "../workspaceShape.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  adminAccess: typeof adminAccess;
  adminPermissions: typeof adminPermissions;
  adminRoles: typeof adminRoles;
  adminUsers: typeof adminUsers;
  aiGuard: typeof aiGuard;
  aiRecap: typeof aiRecap;
  aiRecapHelpers: typeof aiRecapHelpers;
  auth: typeof auth;
  authEmail: typeof authEmail;
  bear: typeof bear;
  bearChat: typeof bearChat;
  bearMatching: typeof bearMatching;
  bearTools: typeof bearTools;
  claudeActions: typeof claudeActions;
  claudeBoard: typeof claudeBoard;
  claudeChanges: typeof claudeChanges;
  claudeContext: typeof claudeContext;
  claudeTasks: typeof claudeTasks;
  claudeThoughts: typeof claudeThoughts;
  crons: typeof crons;
  dayPlans: typeof dayPlans;
  deletedItems: typeof deletedItems;
  designAccess: typeof designAccess;
  designBranches: typeof designBranches;
  designCovers: typeof designCovers;
  designExports: typeof designExports;
  designLive: typeof designLive;
  designLog: typeof designLog;
  designs: typeof designs;
  fontCleanup: typeof fontCleanup;
  http: typeof http;
  mail: typeof mail;
  mcp: typeof mcp;
  mcpAuth: typeof mcpAuth;
  mcpData: typeof mcpData;
  mcpText: typeof mcpText;
  mcpTools: typeof mcpTools;
  morningMail: typeof morningMail;
  noteKinds: typeof noteKinds;
  oauth: typeof oauth;
  oauthRules: typeof oauthRules;
  ownedCounts: typeof ownedCounts;
  plansHelper: typeof plansHelper;
  rateLimit: typeof rateLimit;
  recall: typeof recall;
  recallHelpers: typeof recallHelpers;
  sharing: typeof sharing;
  sharingRules: typeof sharingRules;
  starterContent: typeof starterContent;
  stockPhotos: typeof stockPhotos;
  storageUse: typeof storageUse;
  taskNotes: typeof taskNotes;
  workspace: typeof workspace;
  workspaceRows: typeof workspaceRows;
  workspaceShape: typeof workspaceShape;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
