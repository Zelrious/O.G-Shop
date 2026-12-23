import { useEffect, useState } from 'react';
import { chatModerationApi } from '../../features/chat-moderation/chatModerationApi';
import { disputeApi } from '../../features/disputes/disputeApi';
import { returnCaseApi } from '../../features/disputes/returnCaseApi';
import { isClosedSystemIssue } from '../../features/disputes/systemIssueState';
import { ekycKtvApi } from '../../features/verification';

export interface KtvQueueCounts {
  chatReports: number;
  complaints: number;
  kyc: number;
  disputes: number;
}

const EMPTY: KtvQueueCounts = { chatReports: 0, complaints: 0, kyc: 0, disputes: 0 };

/** Số việc chờ của từng hàng đợi KTV. Hàng đợi nào tải lỗi thì giữ 0, không ảnh hưởng hàng đợi khác. */
export function useKtvQueueCounts(isKtvRole: boolean): KtvQueueCounts {
  const [counts, setCounts] = useState(EMPTY);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const disputesPromise = disputeApi.getDisputes({ status: 'WAITING_KTV_REVIEW', page: 0, size: 1 });
      if (!isKtvRole) {
        // Admin xem không gian KTV chỉ có quyền đọc số tranh chấp.
        const [legacy] = await Promise.allSettled([disputesPromise]);
        if (active && legacy.status === 'fulfilled') {
          setCounts({ ...EMPTY, disputes: legacy.value.totalElements || 0 });
        }
        return;
      }

      const [chat, kyc, legacy, issues, ...returnQueues] = await Promise.allSettled([
        chatModerationApi.getStats(),
        ekycKtvApi.getQueue(0, 1),
        disputesPromise,
        returnCaseApi.getKtvSystemIssues(),
        returnCaseApi.getKtvWorkQueue('AVAILABLE', 1),
        returnCaseApi.getKtvWorkQueue('MY_CASES', 1),
        returnCaseApi.getKtvWorkQueue('AVAILABLE', 2),
        returnCaseApi.getKtvWorkQueue('MY_CASES', 2),
      ]);
      if (!active) return;

      // Một hồ sơ có thể nằm ở nhiều hàng đợi nên đếm theo mã duy nhất.
      const returnCaseIds = new Set<number>();
      for (const queue of returnQueues) {
        if (queue.status === 'fulfilled' && Array.isArray(queue.value)) {
          queue.value.forEach((item) => returnCaseIds.add(item.caseId));
        }
      }

      setCounts({
        chatReports: chat.status === 'fulfilled' ? chat.value.pendingCount || 0 : 0,
        kyc: kyc.status === 'fulfilled' ? kyc.value.totalElements || 0 : 0,
        complaints:
          issues.status === 'fulfilled' && Array.isArray(issues.value)
            ? issues.value.filter((item) => !isClosedSystemIssue(item.state)).length
            : 0,
        disputes: (legacy.status === 'fulfilled' ? legacy.value.totalElements || 0 : 0) + returnCaseIds.size,
      });
    };

    void load();
    return () => {
      active = false;
    };
  }, [isKtvRole]);

  return counts;
}
