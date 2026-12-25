import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../features/auth';
import { Category, marketplaceApi } from '../features/marketplace';
import { CreateOrUpdateProductPayload, ListingForm, listingApi, SellerProductDetail } from '../features/listing';
import { SellerUpgradePrompt } from '../features/listing/components/SellerUpgradePrompt';
import { Alert, Button } from '../shared/components';
import { Icon } from '../shared/components/Icon/Icon';

export const EditListingPage: React.FC = () => {
  const { productId } = useParams<{ productId: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const isSeller = user?.roles.includes('SELLER') ?? false;

  const [categories, setCategories] = useState<Category[]>([]);
  const [initialData, setInitialData] = useState<SellerProductDetail | null>(null);
  const [isLoading, setIsLoading] = useState(isSeller && Boolean(productId));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = () => {
    if (!productId || !isSeller) return;
    setIsLoading(true);
    setLoadError(null);

    Promise.all([
      marketplaceApi.getCategories(),
      listingApi.getSellerProduct(productId),
    ])
      .then(([cats, product]) => {
        setCategories(cats);
        setInitialData(product);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Không thể tải thông tin tin đăng.');
      })
      .finally(() => {
        setIsLoading(false);
      });
  };

  useEffect(() => {
    if (!productId || !isSeller) return;
    let ignore = false;
    Promise.all([
      marketplaceApi.getCategories(),
      listingApi.getSellerProduct(productId),
    ])
      .then(([cats, product]) => {
        if (!ignore) {
          setCategories(cats);
          setInitialData(product);
          setLoadError(null);
          setIsLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!ignore) {
          setLoadError(err instanceof Error ? err.message : 'Không thể tải thông tin tin đăng.');
          setIsLoading(false);
        }
      });
    return () => {
      ignore = true;
    };
  }, [productId, isSeller]);

  const [isMediaLoading, setIsMediaLoading] = useState(false);

  const handleUpdate = async (payload: CreateOrUpdateProductPayload) => {
    if (!productId) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await listingApi.updateProduct(productId, payload);
      navigate('/seller/listings');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Cập nhật tin đăng thất bại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUploadMedia = async (file: File, mediaType: 'IMAGE' | 'VIDEO') => {
    if (!productId) return;
    setIsMediaLoading(true);
    setErrorMessage(null);
    try {
      await listingApi.uploadMedia(productId, file, mediaType);
      const updated = await listingApi.getSellerProduct(productId);
      setInitialData(updated);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Tải media thất bại.');
      throw err;
    } finally {
      setIsMediaLoading(false);
    }
  };

  const handleDeleteMedia = async (mediaId: number) => {
    if (!productId) return;
    setIsMediaLoading(true);
    setErrorMessage(null);
    try {
      await listingApi.deleteMedia(productId, mediaId);
      const updated = await listingApi.getSellerProduct(productId);
      setInitialData(updated);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Xóa media thất bại.');
    } finally {
      setIsMediaLoading(false);
    }
  };

  const handleSubmitForReview = async () => {
    if (!productId) return;
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await listingApi.submitProduct(productId);
      navigate('/seller/listings');
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Gửi duyệt tin đăng thất bại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isSeller) return <SellerUpgradePrompt />;

  if (isLoading) {
    return <div className="og-loading" aria-busy="true" role="status"><div className="og-spinner" /><p>Đang tải tin đăng…</p></div>;
  }

  if (loadError) {
    return (
      <div className="og-return">
        <Link to="/seller/listings" className="og-back"><Icon name="back" size={18} />Tin đăng</Link>
        <Alert type="danger">{loadError}</Alert>
        <div className="og-flow__actions"><Button onClick={loadData}>Thử lại</Button></div>
      </div>
    );
  }

  if (!initialData) {
    return null;
  }

  return (
    <>
      <Link to="/seller/listings" className="og-back"><Icon name="back" size={18} />Tin đăng</Link>
      <h1 className="og-title-l og-compose-title">Sửa tin</h1>
      <ListingForm
        categories={categories}
        initialData={initialData}
        onSubmit={handleUpdate}
        isSubmitting={isSubmitting}
        submitButtonLabel="Lưu tin"
        errorMessage={errorMessage}
        mediaList={initialData.media}
        onUploadMedia={handleUploadMedia}
        onDeleteMedia={handleDeleteMedia}
        onSubmitForReview={handleSubmitForReview}
        isMediaActionLoading={isMediaLoading}
      />
    </>
  );
};
