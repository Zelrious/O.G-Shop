import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { ChatContext } from '../chat-offer/chatContext';
import {
  notificationApi,
  notificationHomePath,
  notificationTarget,
  NotificationAuthRequiredError,
  type NotificationItem,
  type NotificationTargetResolution,
  type NotificationTargetStatus,
} from './notificationApi';

export interface NotificationRouteFeedback {
  status: Exclude<NotificationTargetStatus, 'ALLOWED'>;
  reason: string;
  fallbackPath: string;
  nextStepPath: string | null;
}

interface UseNotificationRoutingOptions {
  onMarkedRead: (owner: number, notificationId: number) => void;
  onError: (message: string | null) => void;
}

function appendResumeNotificationId(path: string, notificationId: number): string {
  if (path.includes('resumeNotificationId=')) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}resumeNotificationId=${notificationId}`;
}

export function useNotificationRouting({ onMarkedRead, onError }: UseNotificationRoutingOptions) {
  const { user, reloadCurrentUser } = useAuth();
  const chat = useContext(ChatContext);
  const navigate = useNavigate();

  const userId = user?.userId;
  const roles = useMemo(() => user?.roles ?? [], [user?.roles]);
  const homePath = notificationHomePath(roles);

  const actorRef = useRef(userId);
  const openSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(new Set<number>());

  const [failedTarget, setFailedTarget] = useState<string | null>(null);
  const [routeFeedback, setRouteFeedback] = useState<NotificationRouteFeedback | null>(null);

  useLayoutEffect(() => {
    actorRef.current = userId;
    openSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    inFlightRef.current.clear();
    setFailedTarget(null);
    setRouteFeedback(null);
  }, [userId]);

  const navigateToTarget = useCallback(
    (target: string, close?: () => void) => {
      close?.();
      if (target.startsWith('/messages?') && chat?.enabled) {
        const conversationId = Number(new URLSearchParams(target.split('?')[1]).get('conversationId'));
        if (conversationId > 0) {
          chat.open({ conversationId });
          return;
        }
      }
      navigate(target);
    },
    [chat, navigate]
  );

  const openById = useCallback(
    async (
      notificationId: number,
      item: NotificationItem | null,
      close?: () => void
    ) => {
      const resumeLocation = {
        pathname: homePath,
        search: `?resumeNotificationId=${notificationId}`,
      };

      if (!user || !userId) {
        close?.();
        navigate('/login', {
          state: {
            from: resumeLocation,
            notice: 'Vui lòng đăng nhập để tiếp tục mở thông báo.',
          },
        });
        return;
      }

      if (inFlightRef.current.has(notificationId)) return;
      inFlightRef.current.add(notificationId);

      const owner = userId;
      const seq = ++openSeqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      onError(null);
      setFailedTarget(null);
      setRouteFeedback(null);

      if (item?.type === 'EKYC_APPROVED') {
        void reloadCurrentUser?.();
      }

      let resolution: NotificationTargetResolution;
      try {
        if (typeof notificationApi.resolveTarget === 'function') {
          resolution = await notificationApi.resolveTarget(notificationId, controller.signal);
        } else {
          const localTarget = item ? notificationTarget(item, roles) : null;
          resolution = localTarget
            ? {
                notificationId,
                status: 'ALLOWED',
                destination: item?.destination ?? null,
                referenceType: item?.referenceType ?? null,
                referenceId: item?.referenceId ?? null,
                targetPath: localTarget,
                fallbackPath: homePath,
                nextStepPath: null,
                reason: null,
              }
            : {
                notificationId,
                status: 'UNSUPPORTED',
                destination: item?.destination ?? null,
                referenceType: item?.referenceType ?? null,
                referenceId: item?.referenceId ?? null,
                targetPath: null,
                fallbackPath: homePath,
                nextStepPath: null,
                reason: 'Thông báo này chưa có màn hình đích phù hợp. Bạn có thể xem lại trong danh sách thông báo.',
              };
        }
      } catch (reason) {
        inFlightRef.current.delete(notificationId);
        if (controller.signal.aborted || actorRef.current !== owner || openSeqRef.current !== seq) {
          return;
        }
        if (reason instanceof NotificationAuthRequiredError) {
          close?.();
          navigate('/login', {
            state: {
              from: resumeLocation,
              notice: reason.message,
            },
          });
          return;
        }
        onError(reason instanceof Error ? reason.message : 'Chưa thể kiểm tra đích thông báo.');
        return;
      }

      if (controller.signal.aborted || actorRef.current !== owner || openSeqRef.current !== seq) {
        inFlightRef.current.delete(notificationId);
        return;
      }

      if (resolution.status !== 'ALLOWED' || !resolution.targetPath) {
        const nextStep =
          resolution.status === 'REQUIRES_EKYC'
            ? appendResumeNotificationId(resolution.nextStepPath || '/seller-verification', notificationId)
            : resolution.nextStepPath ?? null;
        setRouteFeedback({
          status: resolution.status === 'ALLOWED' ? 'UNSUPPORTED' : resolution.status,
          reason:
            resolution.reason ||
            'Nội dung này không còn tồn tại, ngoài phạm vi quyền hoặc chưa có màn hình phù hợp.',
          fallbackPath: resolution.fallbackPath || homePath,
          nextStepPath: nextStep,
        });
        inFlightRef.current.delete(notificationId);
        return;
      }

      const verifiedTarget = resolution.targetPath;

      try {
        if (!item?.read) {
          await notificationApi.read(notificationId);
        }
        if (actorRef.current !== owner || openSeqRef.current !== seq) {
          return;
        }
        if (!item?.read) {
          onMarkedRead(owner, notificationId);
          window.dispatchEvent(new Event('og-notifications-read'));
        }
        navigateToTarget(verifiedTarget, close);
      } catch (reason) {
        if (actorRef.current !== owner || openSeqRef.current !== seq) {
          return;
        }
        if (reason instanceof NotificationAuthRequiredError) {
          close?.();
          navigate('/login', {
            state: {
              from: resumeLocation,
              notice: reason.message,
            },
          });
          return;
        }
        onError(reason instanceof Error ? reason.message : 'Chưa ghi nhận đã đọc.');
        setFailedTarget(verifiedTarget);
      } finally {
        inFlightRef.current.delete(notificationId);
      }
    },
    [homePath, navigate, navigateToTarget, onError, onMarkedRead, reloadCurrentUser, roles, user, userId]
  );

  const openNotification = useCallback(
    async (item: NotificationItem, close?: () => void) => {
      await openById(item.id, item, close);
    },
    [openById]
  );

  const resumeNotification = useCallback(
    async (notificationId: number) => {
      await openById(notificationId, null);
    },
    [openById]
  );

  const clearRouteFeedback = useCallback(() => {
    setRouteFeedback(null);
    setFailedTarget(null);
  }, []);

  return {
    homePath,
    failedTarget,
    routeFeedback,
    clearRouteFeedback,
    navigateToTarget,
    openNotification,
    resumeNotification,
  };
}
