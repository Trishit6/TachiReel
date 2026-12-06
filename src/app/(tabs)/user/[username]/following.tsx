import { privatePageMetadata } from '../../../../lib/seo';
import { FollowListScreen } from '../../../../components/FollowListScreen';

export default function FollowingScreen() {
  return <FollowListScreen mode="following" />;
}

export function generateMetadata() {
  return privatePageMetadata({
    title: 'Following',
    description: 'Accounts this TachiReel profile follows.',
    path: '/following',
  });
}

export function generateStaticParams() {
  return [];
}
