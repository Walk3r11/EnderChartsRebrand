import { publicationCanonical } from "../../../../lib/site-indexing";
import { ReleaseList } from "../../_history/listings";
import {
  DetailHeader,
  DetailSection,
  LookupState,
  offset,
  publicHref,
  publicId,
  type PublicQuery,
} from "../../_history/parts";
import { getPublic, type PublicFamily } from "../../../../lib/public-api";
import "../../_history/history.css";

const limit = 20;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const id = publicId((await params).id);
  const subject = await getPublic<PublicFamily>(`/release-families/${id}`);
  return {
    ...publicationCanonical(`/release-families/${id}`),
    title: subject.status === "ok" ? subject.data.title : "Release family",
  };
}

export default async function FamilyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<PublicQuery>;
}) {
  const [{ id: routeId }, query] = await Promise.all([params, searchParams]);
  const id = publicId(routeId);
  const current = offset(query.offset);
  const path = "/release-families/" + id;
  const result = await getPublic<PublicFamily>("/release-families/" + id, {
    offset: current,
    limit,
  });
  if (result.status !== "ok")
    return (
      <LookupState result={result} subject="Release family" retry={path} />
    );
  const family = result.data;
  return (
    <article className="pub-detail">
      <DetailHeader
        kind="release-family"
        title={family.title}
        descriptor="Release family"
        artworkRef={family.artworkRef}
        artworkWidth={family.artworkWidth}
      />
      <DetailSection id="releases" title="Public editions">
        <ReleaseList
          page={family.releases}
          current={current}
          pageSize={limit}
          href={(value) =>
            publicHref(path, { offset: value || null }, "releases")
          }
        />
      </DetailSection>
    </article>
  );
}
