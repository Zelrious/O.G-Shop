import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useWebcam } from '../hooks/useWebcam';
import { quickAuthApi } from '../quickAuthApi';
import { Alert, Button, Modal } from '../../../shared/components';
import { Icon } from '../../../shared/components/Icon/Icon';

// Mũi tên chỉ hướng di chuyển cho mỗi cue từ backend; căn giữa ngang bằng left:'50%' khi cần.
/** Góc xoay của mũi tên chỉ hướng cần dịch khuôn mặt; các gợi ý khác đã có câu hướng dẫn. */
const DIRECTION_ANGLE: Record<string, number> = { move_left: 0, move_up: 90, move_right: 180, move_down: 270 };

// Helper function to get user-friendly guidance message based on frame_status and directional_cue
function getQuickAuthGuidance(instruction: string | undefined, frameStatus: string | undefined, directionalCue: string | undefined): string {
  if (instruction && instruction.trim()) return instruction;

  const status = frameStatus || '';
  const cue = directionalCue || '';

  switch (status) {
    case 'COLLECTING_FRAMES':
      return 'Đang nhận diện khuôn mặt, vui lòng giữ yên...';
    case 'FACE_NOT_FOUND':
      return 'Vui lòng nhìn thẳng và đưa khuôn mặt vào giữa khung tròn';
    case 'TOO_MANY_FACES':
      return 'Phát hiện nhiều người! Vui lòng chỉ một mình trong khung hình';
    case 'DISTANCE_ISSUE':
      switch (cue) {
        case 'move_closer': return 'Hãy đưa khuôn mặt lại gần camera hơn';
        case 'move_farther': return 'Hãy đưa khuôn mặt lùi xa camera một chút';
        default: return 'Khoảng cách chưa phù hợp, hãy điều chỉnh lại vị trí';
      }
    case 'FACE_OFF_CENTER':
      switch (cue) {
        case 'move_right': return 'Vui lòng dịch sang phải một chút';
        case 'move_left': return 'Vui lòng dịch sang trái một chút';
        case 'move_up': return 'Vui lòng hạ camera hoặc ngẩng mặt lên một chút';
        case 'move_down': return 'Vui lòng nâng camera một chút';
        case 'center_face': return 'Hãy đưa khuôn mặt vào giữa khung tròn';
        default: return 'Khuôn mặt lệch tâm, hãy căn chỉnh vào giữa';
      }
    case 'IMAGE_QUALITY_ISSUE':
      switch (cue) {
        case 'hold_steady': return 'Ảnh bị mờ hoặc rung tay, vui lòng giữ yên camera';
        case 'more_light': return 'Ánh sáng quá tối, vui lòng bật thêm đèn';
        case 'less_light': return 'Ảnh bị chói sáng, vui lòng điều chỉnh góc quay';
        default: return 'Chất lượng ảnh không đạt, vui lòng điều chỉnh';
      }
    case 'MATCHED':
      return 'Khuôn mặt hợp lệ! Vui lòng giữ yên...';
    case 'NOT_MATCHED':
      return 'Khuôn mặt chưa khớp với mẫu eKYC, vui lòng căn chỉnh lại';
    default:
      return 'Đang quét tự động liên tục, vui lòng nhìn thẳng vào camera...';
  }
}

export interface QuickFaceAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (resultId: string) => void;
  onNeedEkyc?: () => void;
  purpose?: string;
  title?: string;
  description?: string;
  countdownDurationMs?: number; // Mặc định 1000ms (1 giây) đồng bộ với eKYC FaceScanner
}

type ModalStatus =
  | 'INIT'
  | 'ALREADY_VERIFIED'
  | 'READY_TO_SCAN'
  | 'SCANNING'
  | 'HOLDING'
  | 'SUCCESS'
  | 'ERROR'
  | 'NEED_EKYC';

export const QuickFaceAuthModal: React.FC<QuickFaceAuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  onNeedEkyc,
  purpose = 'SENSITIVE_TRANSACTION',
  title = 'Xác thực nhanh khuôn mặt',
  description = 'Vui lòng quét khuôn mặt để tiếp tục thao tác bảo mật.',
  countdownDurationMs = 1000,
}) => {
  const { videoRef, isStreaming, cameraError, startCamera, stopCamera, captureFrame } = useWebcam();

  const [status, setStatus] = useState<ModalStatus>('INIT');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [guidanceMessage, setGuidanceMessage] = useState<string>('Vui lòng căn chỉnh khuôn mặt vào giữa khung tròn');
  const [guidanceType, setGuidanceType] = useState<'info' | 'warning' | 'success'>('info');
  const [directionalCue, setDirectionalCue] = useState<string | null>(null);
  const [holdProgress, setHoldProgress] = useState<number>(0);
  const [holdRemainingSeconds, setHoldRemainingSeconds] = useState<number>(countdownDurationMs / 1000);

  // Stabilize callbacks using refs to prevent render-loop triggers
  const onSuccessRef = useRef(onSuccess);
  const onCloseRef = useRef(onClose);
  const onNeedEkycRef = useRef(onNeedEkyc);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
    onCloseRef.current = onClose;
    onNeedEkycRef.current = onNeedEkyc;
  }, [onSuccess, onClose, onNeedEkyc]);

  const isVerifyingRef = useRef<boolean>(false);
  const isSuccessRef = useRef<boolean>(false);
  const holdStartTimeRef = useRef<number | null>(null);
  const lastValidTimestampRef = useRef<number | null>(null);
  const lastValidResultIdRef = useRef<string | null>(null);
  const scanIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const holdTickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Cleanup camera and timers
  const cleanup = useCallback(() => {
    stopCamera();
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (holdTickRef.current) {
      clearInterval(holdTickRef.current);
      holdTickRef.current = null;
    }
    holdStartTimeRef.current = null;
    lastValidTimestampRef.current = null;
    isVerifyingRef.current = false;
    isSuccessRef.current = false;
  }, [stopCamera]);

  const handleClose = useCallback(() => {
    cleanup();
    onCloseRef.current();
  }, [cleanup]);

  // Lock body scroll when modal is open
  useEffect(() => {
    if (!isOpen) return;
    const prev = document.body.style.overflow;
    if (prev !== 'hidden') {
      document.body.style.overflow = 'hidden';
    }

    return () => {
      document.body.style.overflow = prev === 'hidden' ? '' : prev;
    };
  }, [isOpen]);

  // Handle ESC key to close modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && status !== 'SUCCESS') {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, status, handleClose]);

  // Initialize session when modal opens
  useEffect(() => {
    if (!isOpen) {
      cleanup();
      return;
    }

    let isMounted = true;
    setStatus('INIT');
    setErrorMessage(null);
    setDirectionalCue(null);
    setSessionId(null);
    setHoldProgress(0);
    setHoldRemainingSeconds(countdownDurationMs / 1000);
    setGuidanceMessage('Vui lòng căn chỉnh khuôn mặt vào giữa khung tròn');
    setGuidanceType('info');
    isSuccessRef.current = false;
    isVerifyingRef.current = false;
    holdStartTimeRef.current = null;
    lastValidTimestampRef.current = null;
    lastValidResultIdRef.current = null;

    quickAuthApi
      .init(purpose)
      .then((res) => {
        if (!isMounted) return;

        // Flow 2a: If already verified and valid
        if (res.alreadyVerified && res.resultId) {
          setStatus('ALREADY_VERIFIED');
          const timeout = setTimeout(() => {
            if (isMounted) {
              onSuccessRef.current(res.resultId!);
              handleClose();
            }
          }, 600);
          return () => clearTimeout(timeout);
        }

        if (res.sessionId) {
          setSessionId(res.sessionId);
          setStatus('SCANNING');
          startCamera();
        } else {
          setStatus('ERROR');
          setErrorMessage('Không nhận được mã phiên xác thực từ máy chủ.');
        }
      })
      .catch((err: Error) => {
        if (!isMounted) return;
        const msg = err.message || 'Lỗi khi khởi tạo phiên xác thực.';
        if (msg.includes('chưa hoàn tất eKYC') || msg.includes('hết hạn')) {
          setStatus('NEED_EKYC');
        } else {
          setStatus('ERROR');
          setErrorMessage(msg);
        }
      });

    return () => {
      isMounted = false;
      cleanup();
    };
  }, [isOpen, purpose, cleanup, handleClose, startCamera, countdownDurationMs]);

  // Lighting check directly from video canvas (failsafe)
  const checkLighting = useCallback((): { isOk: boolean; message?: string } => {
    if (!videoRef.current) return { isOk: true };
    const video = videoRef.current;
    if (video.videoWidth === 0 || video.videoHeight === 0) return { isOk: true };
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 60;
      canvas.height = 60;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { isOk: true };
      const sx = Math.floor(video.videoWidth * 0.25);
      const sy = Math.floor(video.videoHeight * 0.25);
      const sw = Math.floor(video.videoWidth * 0.5);
      const sh = Math.floor(video.videoHeight * 0.5);
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, 60, 60);
      const imgData = ctx.getImageData(0, 0, 60, 60).data;
      let totalBrightness = 0;
      const totalPixels = imgData.length / 4;
      for (let i = 0; i < imgData.length; i += 4) {
        totalBrightness += (imgData[i] * 299 + imgData[i + 1] * 587 + imgData[i + 2] * 114) / 1000;
      }
      const avg = totalBrightness / totalPixels;
      if (avg < 15) return { isOk: false, message: 'Ánh sáng quá tối, vui lòng bật thêm đèn' };
      if (avg > 252) return { isOk: false, message: 'Ảnh khuôn mặt bị chói sáng, vui lòng điều chỉnh góc quay' };
      return { isOk: true };
    } catch {
      return { isOk: true };
    }
  }, [videoRef]);

  // Vòng lặp đếm giữ 2 giây liên tục (Hold Tick Loop)
  useEffect(() => {
    if (!isStreaming) return;

    holdTickRef.current = setInterval(() => {
      if (holdStartTimeRef.current !== null && !isSuccessRef.current) {
        const elapsed = Date.now() - holdStartTimeRef.current;
        const progress = Math.min(100, (elapsed / countdownDurationMs) * 100);
        const remaining = Math.max(0, (countdownDurationMs - elapsed) / 1000);

        setHoldProgress(progress);
        setHoldRemainingSeconds(parseFloat(remaining.toFixed(1)));
        setGuidanceMessage(`Khuôn mặt hợp lệ! Vui lòng giữ yên (${remaining.toFixed(1)}s)...`);
        setGuidanceType('success');

        // Khi giữ đủ 2 giây hợp lệ liên tục -> THÀNH CÔNG!
        if (elapsed >= countdownDurationMs) {
          holdStartTimeRef.current = null;
          isSuccessRef.current = true;
          setStatus('SUCCESS');
          setErrorMessage(null);
          setDirectionalCue(null);

          if (scanIntervalRef.current) {
            clearInterval(scanIntervalRef.current);
            scanIntervalRef.current = null;
          }
          if (holdTickRef.current) {
            clearInterval(holdTickRef.current);
            holdTickRef.current = null;
          }

          stopCamera();

          const resultIdToDeliver = lastValidResultIdRef.current;
          setTimeout(() => {
            if (resultIdToDeliver) {
              onSuccessRef.current(resultIdToDeliver);
            }
            handleClose();
          }, 800);
        }
      }
    }, 40);

    return () => {
      if (holdTickRef.current) clearInterval(holdTickRef.current);
    };
  }, [isStreaming, countdownDurationMs, stopCamera, handleClose]);

  // Execute scan tick (used in continuous loop)
  const performContinuousScanTick = useCallback(async () => {
    if (
      isVerifyingRef.current ||
      isSuccessRef.current ||
      !sessionId ||
      !isStreaming
    ) {
      return;
    }

    const lighting = checkLighting();
    if (!lighting.isOk) {
      if (holdStartTimeRef.current !== null) {
        holdStartTimeRef.current = null;
        lastValidTimestampRef.current = null;
        setHoldProgress(0);
        setStatus('SCANNING');
      }
      setGuidanceMessage(lighting.message || 'Ánh sáng chưa phù hợp');
      setGuidanceType('warning');
      return;
    }

    const frameBase64 = captureFrame();
    if (!frameBase64) return;

    isVerifyingRef.current = true;
    try {
      const res = await quickAuthApi.verify(sessionId, frameBase64);
      if (!isOpen || isSuccessRef.current) return;

      if (res.match && res.resultId) {
        const now = Date.now();
        lastValidResultIdRef.current = res.resultId;
        lastValidTimestampRef.current = now;
        setDirectionalCue(null);
        setErrorMessage(null);

        // Bắt đầu đếm giữ 2s nếu chưa bắt đầu
        if (holdStartTimeRef.current === null) {
          holdStartTimeRef.current = now;
          setStatus('HOLDING');
        }
        return;
      }

      // Mặt chưa khớp hoặc cần điều chỉnh tư thế
      const now = Date.now();
      // Smart Tolerance Buffer (Dung sai đệm 1200ms):
      // Nếu lỡ trượt 1-2 frame tick do chớp mắt hoặc mạng trễ, không reset ngay về 0
      const isWithinTolerance =
        holdStartTimeRef.current !== null &&
        lastValidTimestampRef.current !== null &&
        now - lastValidTimestampRef.current <= 1200;

      if (!isWithinTolerance) {
        holdStartTimeRef.current = null;
        lastValidTimestampRef.current = null;
        setHoldProgress(0);
        setStatus('SCANNING');

        setDirectionalCue(res.directionalCue || null);
        const displayMsg = getQuickAuthGuidance(res.message, res.frameStatus, res.directionalCue);
        setGuidanceMessage(displayMsg || 'Vui lòng nhìn thẳng và căn chỉnh khuôn mặt vào giữa khung tròn.');
        setGuidanceType(res.frameStatus === 'COLLECTING_FRAMES' ? 'info' : 'warning');
      }
    } catch (err: unknown) {
      if (!isOpen || isSuccessRef.current) return;
      const now = Date.now();
      const isWithinTolerance =
        holdStartTimeRef.current !== null &&
        lastValidTimestampRef.current !== null &&
        now - lastValidTimestampRef.current <= 1200;

      if (!isWithinTolerance) {
        holdStartTimeRef.current = null;
        lastValidTimestampRef.current = null;
        setHoldProgress(0);
        setStatus('SCANNING');
        const msg = err instanceof Error ? err.message : 'Đang quét tự động liên tục...';
        setGuidanceMessage(msg);
        setGuidanceType('warning');
      }
    } finally {
      isVerifyingRef.current = false;
    }
  }, [sessionId, isStreaming, captureFrame, checkLighting, isOpen]);

  // Continuous auto-scan loop: scans every 400ms automatically
  useEffect(() => {
    if (isOpen && isStreaming && sessionId && status !== 'SUCCESS' && status !== 'NEED_EKYC') {
      if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);

      // Bắn frame quét đầu tiên tức thì (50ms) ngay khi camera sẵn sàng thay vì chờ trễ 400ms
      const initialTimer = setTimeout(() => {
        void performContinuousScanTick();
      }, 50);

      scanIntervalRef.current = setInterval(() => {
        void performContinuousScanTick();
      }, 400);

      return () => {
        clearTimeout(initialTimer);
        if (scanIntervalRef.current) {
          clearInterval(scanIntervalRef.current);
          scanIntervalRef.current = null;
        }
      };
    }
  }, [isOpen, isStreaming, sessionId, status, performContinuousScanTick]);

  // Nút chấp thuận tạm thời phục vụ kiểm thử luồng nghiệp vụ
  const handleTestBypass = useCallback(async () => {
    if (!sessionId || isSuccessRef.current) return;
    try {
      setGuidanceMessage('Đang kích hoạt chấp thuận xác thực thử nghiệm...');
      setGuidanceType('info');
      const res = await quickAuthApi.verify(sessionId, '__TEST_BYPASS__');
      if (res.match && res.resultId) {
        lastValidResultIdRef.current = res.resultId;
        isSuccessRef.current = true;
        setStatus('SUCCESS');
        stopCamera();
        setTimeout(() => {
          onSuccessRef.current(res.resultId!);
          handleClose();
        }, 500);
      }
    } catch {
      // Fallback cục bộ
      const fallbackId = sessionId;
      isSuccessRef.current = true;
      setStatus('SUCCESS');
      stopCamera();
      setTimeout(() => {
        onSuccessRef.current(fallbackId);
        handleClose();
      }, 500);
    }
  }, [sessionId, stopCamera, handleClose]);

  if (!isOpen) return null;

  const scanning = status === 'READY_TO_SCAN' || status === 'SCANNING' || status === 'HOLDING' || status === 'SUCCESS' || status === 'ERROR';
  const arrowAngle = directionalCue ? DIRECTION_ANGLE[directionalCue] : undefined;

  return (
    <Modal title={title} closeLabel="Đóng cửa sổ" busy={status === 'SUCCESS'} onClose={handleClose}>
      <div className="og-face">
        {status !== 'NEED_EKYC' && <p>{description}</p>}

        {status === 'INIT' && <div className="og-loading" role="status"><div className="og-spinner" /><p>Đang bật camera…</p></div>}

        {status === 'ALREADY_VERIFIED' && (
          <div className="og-notice og-notice--success" role="status"><Icon name="check" size={18} /><p>Đã xác thực danh tính hợp lệ. Đang chuyển tiếp…</p></div>
        )}

        {status === 'NEED_EKYC' && <>
          <p><strong>Bạn cần xác minh danh tính trước.</strong> Tài khoản chưa xác minh CCCD, hoặc ảnh khuôn mặt đã lưu hết hạn.</p>
          <div className="og-flow__actions">
            <Button
              type="button"
              onClick={() => {
                handleClose();
                if (onNeedEkycRef.current) {
                  onNeedEkycRef.current();
                }
              }}
            >
              Xác minh danh tính
            </Button>
            <Button variant="ghost" type="button" onClick={handleClose}>Để sau</Button>
          </div>
        </>}

        {scanning && <>
          {cameraError && <Alert type="danger">{cameraError}</Alert>}
          {errorMessage && <Alert type="danger">{errorMessage}</Alert>}

          <div className={`og-face__ring${status === 'SUCCESS' || status === 'HOLDING' ? ' is-good' : guidanceType === 'warning' ? ' is-warn' : ''}`}>
            <video ref={videoRef} autoPlay playsInline muted />
            {status !== 'SUCCESS' && arrowAngle !== undefined && (
              <span className="og-face__arrow" style={{ transform: `rotate(${arrowAngle}deg)` }}><Icon name="back" size={48} /></span>
            )}
            {status === 'SUCCESS' && <div className="og-face__done" role="status"><Icon name="check" size={48} /><strong>Thành công!</strong></div>}
          </div>

          {status !== 'SUCCESS' && <>
            <div className="og-face__bar"><span style={{ width: `${holdProgress}%` }} /></div>
            <p className="og-face__guide" role="status">
              <strong>{status === 'HOLDING' ? `Giữ yên (${holdRemainingSeconds.toFixed(1)}s)` : 'Đang quét'}</strong>
              {guidanceMessage}
            </p>
            <div className="og-flow__actions">
              <Button variant="outline" type="button" onClick={handleClose}>Hủy xác thực</Button>
              <Button variant="ghost" type="button" onClick={handleTestBypass}>Chấp thuận để Test luồng</Button>
            </div>
          </>}
        </>}
      </div>
    </Modal>
  );
};
