import { privatePageMetadata } from '../../../../lib/seo';
import { FollowListScreen } from '../../../../components/FollowListScreen';

export default function FollowersScreen() {
  return <FollowListScreen mode="followers" />;
}

export function generateMetadata() {
  return privatePageMetadata({
    title: 'Followers',
    description: 'People following this TachiReel profile.',
    path: '/followers',
  });
}

export function generateStaticParams() {
  return [];
}
