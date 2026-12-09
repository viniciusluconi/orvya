import { Skeleton } from '@orvya/ui';

export const Lines = () => (
  <div className="w-full max-w-md">
    <Skeleton count={3} />
  </div>
);

export const Block = () => (
  <div className="w-full max-w-md">
    <Skeleton height={120} />
  </div>
);
