import { Icon } from '../shared/components/Icon/Icon';
import React, { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../features/auth';
import { Category, marketplaceApi } from '../features/marketplace';
import { SellerUpgradePrompt } from '../features/listing/components/SellerUpgradePrompt';
import { CreateOrUpdateProductPayload, ListingForm, listingApi } from '../features/listing';

export const CreateListingPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const isSeller = user?.roles.includes('SELLER') ?? false;

  const [categories, setCategories] = useState<Category[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    marketplaceApi.getCategories()
      .then(setCategories)
      .catch((err) => console.error('Không thể tải categories:', err));
  }, []);

  const handleCreate = async (payload: CreateOrUpdateProductPayload) => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const created = await listingApi.createProduct(payload);
      navigate(`/seller/listings/${created.productId}/edit`);
    } catch (err: unknown) {
      setErrorMessage(err instanceof Error ? err.message : 'Tạo tin đăng thất bại. Vui lòng thử lại.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isSeller) return <SellerUpgradePrompt />;

  return (
    <>
      <Link to="/seller/listings" className="og-back"><Icon name="back" size={18} />Tin đăng</Link>
      <h1 className="og-title-l og-compose-title">Đăng bán</h1>
      <ListingForm
        categories={categories}
        onSubmit={handleCreate}
        isSubmitting={isSubmitting}
        submitButtonLabel="Tạo bản nháp"
        errorMessage={errorMessage}
      />
    </>
  );
};
