import { useState } from 'react';
import { Pagination } from '@orvya/ui';

export const Default = () => {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(30);
  return <Pagination page={page} pageSize={size} total={134} onPage={setPage} onPageSize={setSize} />;
};

export const MiddlePage = () => {
  const [page, setPage] = useState(3);
  return <Pagination page={page} pageSize={30} total={134} onPage={setPage} />;
};
