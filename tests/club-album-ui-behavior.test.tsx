// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClubAlbum } from "../client/src/lib/clubAlbumsApi";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  deletePhoto: vi.fn(),
  deleteAlbum: vi.fn(),
  toggleLike: vi.fn(),
  createComment: vi.fn(),
  deleteComment: vi.fn(),
}));

vi.mock("../client/src/lib/clubAlbumsApi", () => ({
  apiListClubAlbums: api.list,
  apiCreateClubAlbum: api.create,
  apiUpdateClubAlbum: api.update,
  apiUploadClubAlbumPhoto: api.upload,
  apiDeleteClubAlbumPhoto: api.deletePhoto,
  apiDeleteClubAlbum: api.deleteAlbum,
  apiToggleClubAlbumPhotoLike: api.toggleLike,
  apiCreateClubAlbumPhotoComment: api.createComment,
  apiDeleteClubAlbumPhotoComment: api.deleteComment,
}));

vi.mock("../client/src/components/PlayerAvatar", () => ({
  PlayerAvatar: ({ name }: { name: string }) => <div aria-label={`${name} avatar`} />,
}));

import { ClubAlbumTab, getCuratedClubAlbumCover, prepareClubAlbumPhoto } from "../client/src/components/club/ClubAlbumTab";

const baseProps = {
  clubId: "club-1",
  clubName: "1904 Chess Club",
  clubAvatarUrl: null,
  canManage: false,
  canUpload: false,
  currentUserName: "Owner",
  accent: "#4CAF50",
  isDark: true,
};

function albumWithPhotos(photoCount = 6): ClubAlbum {
  return {
    id: "album-1",
    clubId: "club-1",
    title: "Championship Night",
    description: "Final-round boards and the trophy presentation.",
    eventDate: "2026-08-24",
    coverImageUrl: null,
    createdByName: "Owner",
    createdAt: "2026-08-24T19:00:00.000Z",
    updatedAt: "2026-08-24T19:00:00.000Z",
    photos: Array.from({ length: photoCount }, (_, index) => ({
      id: `photo-${index + 1}`,
      albumId: "album-1",
      url: `/api/clubs/club-1/albums/album-1/photos/photo-${index + 1}/file`,
      caption: `Round photo ${index + 1}`,
      altText: `Players at round ${index + 1}`,
      width: 1600,
      height: 1000,
      sortOrder: index,
      createdAt: "2026-08-24T19:00:00.000Z",
      likeCount: 0,
      likedByViewer: false,
      comments: [],
    })),
  };
}

describe("ClubAlbumTab rendered behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.list.mockResolvedValue([]);
  });

  afterEach(() => cleanup());

  it("uses an opaque light header surface and solid readable heading, metadata, and description colors", async () => {
    render(<ClubAlbumTab {...baseProps} isDark={false} />);
    const header = screen.getByTestId("club-albums-header");
    expect(header.className).toContain("bg-[#eef6ef]");
    expect(header.className).toContain("text-[#173a26]");
    expect(header.getAttribute("aria-labelledby")).toBe("club-albums-heading");
    expect(within(header).getByText("Photos").className).toContain("text-[#476450]");
    expect(within(header).getByText(/A visual record/).className).toContain("text-base");
    expect(within(header).getByText(/A visual record/).className).toContain("text-[#476450]");
    await screen.findByText("No albums yet");
  });

  it("preserves the dark header's borderless surface and strengthens secondary text", async () => {
    render(<ClubAlbumTab {...baseProps} />);
    const header = screen.getByTestId("club-albums-header");
    expect(header.className).not.toContain("bg-[#eef6ef]");
    expect(within(header).getByText("Photos").className).toContain("text-white/70");
    await screen.findByText("No albums yet");
  });

  it.each(["#4CAF50", "#ffffff", "#000000", "#757575", "#767676", "#fbbf24", "#fff", "#123"])("keeps header action labels above WCAG AA with custom accent %s", async (accent) => {
    render(<ClubAlbumTab {...baseProps} canManage accent={accent} />);
    const buttons = within(screen.getByTestId("club-albums-header")).getAllByRole("button", { name: "Create album" });
    const luminance = (rgb: string) => {
      const [r, g, b] = rgb.match(/\d+/g)!.map(Number).map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const button of buttons) {
      const background = luminance(button.style.backgroundColor);
      const foreground = luminance(button.style.color);
      expect((Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
    await screen.findByText("No albums yet");
  });

  it("uses the supplied category artwork for tournament, league, and meetup album covers", () => {
    expect(getCuratedClubAlbumCover("Chess Tournaments")).toBe("/manus-storage/chess-tournaments_23c8b088.jpg");
    expect(getCuratedClubAlbumCover("Chess Leagues")).toBe("/manus-storage/chess-leagues_770bca1d.jpg");
    expect(getCuratedClubAlbumCover("Chess Club Meetups")).toBe("/manus-storage/chess-club-meetups_c17d81ae.jpg");
    expect(getCuratedClubAlbumCover("Club Photos")).toBeNull();
  });

  it("renders all three shared category albums for visitors without exposing owner controls", async () => {
    api.list.mockResolvedValue([
      { ...albumWithPhotos(0), id: "album-tournaments", title: "Chess Tournaments", coverImageUrl: null },
      { ...albumWithPhotos(0), id: "album-leagues", title: "Chess Leagues", coverImageUrl: null },
      { ...albumWithPhotos(0), id: "album-meetups", title: "Chess Club Meetups", coverImageUrl: null },
    ]);

    render(<ClubAlbumTab {...baseProps} canManage={false} />);

    expect(await screen.findByAltText("Chess Tournaments album cover")).toBeTruthy();
    expect(screen.getByAltText("Chess Leagues album cover")).toBeTruthy();
    expect(screen.getByAltText("Chess Club Meetups album cover")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /edit chess/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete chess/i })).toBeNull();
  });

  it("opens a shared category cover in the lightbox and exposes Upload Photos to active members", async () => {
    api.list.mockResolvedValue([{ ...albumWithPhotos(0), id: "album-tournaments", title: "Chess Tournaments", coverImageUrl: null }]);
    render(<ClubAlbumTab {...baseProps} canUpload />);

    fireEvent.click(await screen.findByRole("button", { name: "Open Chess Tournaments album" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByAltText("Chess Tournaments album cover")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Upload photos to Chess Tournaments" }));
    expect(await screen.findByRole("heading", { name: "Upload photos to Chess Tournaments" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Drop photos here or choose event photos" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload photos" })).toBeTruthy();
  });

  it.each([375, 1440])("keeps shared Album lightbox and upload controls accessible at a %ipx viewport", async (width) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    window.dispatchEvent(new Event("resize"));
    api.list.mockResolvedValue([{ ...albumWithPhotos(0), id: "album-meetups", title: "Chess Club Meetups", coverImageUrl: null }]);

    render(<ClubAlbumTab {...baseProps} canUpload />);

    fireEvent.click(await screen.findByRole("button", { name: "Open Chess Club Meetups album" }));
    const gallery = await screen.findByRole("dialog");
    expect(within(gallery).getByRole("button", { name: "Upload photos to Chess Club Meetups" })).toBeTruthy();
    expect(within(gallery).getByRole("button", { name: "Close photo viewer" })).toBeTruthy();
  });

  it("shows drag feedback and routes dropped files through the existing image validation flow", async () => {
    api.list.mockResolvedValue([{ ...albumWithPhotos(0), id: "album-tournaments", title: "Chess Tournaments", coverImageUrl: null }]);
    render(<ClubAlbumTab {...baseProps} canUpload />);

    fireEvent.click(await screen.findByRole("button", { name: "Upload photos to Chess Tournaments" }));
    const dropZone = await screen.findByRole("button", { name: "Drop photos here or choose event photos" });
    fireEvent.dragEnter(dropZone, { dataTransfer: { files: [] } });
    expect(screen.getByText("Drop photos to add them")).toBeTruthy();

    fireEvent.drop(dropZone, { dataTransfer: { files: [new File(["not-a-photo"], "notes.txt", { type: "text/plain" })] } });
    expect((await screen.findByRole("alert")).textContent).toContain("notes.txt is not a supported JPEG, PNG, or WebP image");
  });

  it.each([375, 1440])("keeps the drag-and-drop target and keyboard picker fallback usable at a %ipx viewport", async (width) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    window.dispatchEvent(new Event("resize"));
    api.list.mockResolvedValue([{ ...albumWithPhotos(0), id: "album-leagues", title: "Chess Leagues", coverImageUrl: null }]);
    const clickInput = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    render(<ClubAlbumTab {...baseProps} canUpload />);

    fireEvent.click(await screen.findByRole("button", { name: "Upload photos to Chess Leagues" }));
    const dropZone = await screen.findByRole("button", { name: "Drop photos here or choose event photos" });
    fireEvent.dragEnter(dropZone, { dataTransfer: { files: [] } });
    expect(screen.getByText("Drop photos to add them")).toBeTruthy();
    fireEvent.keyDown(dropZone, { key: " " });
    expect(clickInput).toHaveBeenCalled();
    clickInput.mockRestore();
  });

  it("prepares, queues, and submits a valid dropped image through the shared Album modal", async () => {
    class TestImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 640;
      naturalHeight = 480;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    }
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(new Blob(["optimized"], { type: "image/webp" })));
    const createObjectUrl = vi.fn(() => "blob:queued-photo");
    const revokeObjectUrl = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });
    vi.stubGlobal("Image", TestImage);
    api.list.mockResolvedValue([{ ...albumWithPhotos(0), id: "album-meetups", title: "Chess Club Meetups", coverImageUrl: null }]);

    try {
      render(<ClubAlbumTab {...baseProps} canUpload />);
      fireEvent.click(await screen.findByRole("button", { name: "Upload photos to Chess Club Meetups" }));
      const dropZone = await screen.findByRole("button", { name: "Drop photos here or choose event photos" });
      fireEvent.drop(dropZone, { dataTransfer: { files: [new File(["source-image"], "round-one.png", { type: "image/png" })] } });

      expect(await screen.findByDisplayValue("round one")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Upload photos" }));
      await waitFor(() => expect(api.upload).toHaveBeenCalledWith("club-1", "album-meetups", expect.objectContaining({ caption: "round one" })));
    } finally {
      getContext.mockRestore();
      toBlob.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("keeps all three shared category albums editable and deletable for club owners", async () => {
    api.list.mockResolvedValue([
      { ...albumWithPhotos(0), id: "album-tournaments", title: "Chess Tournaments", coverImageUrl: null },
      { ...albumWithPhotos(0), id: "album-leagues", title: "Chess Leagues", coverImageUrl: null },
      { ...albumWithPhotos(0), id: "album-meetups", title: "Chess Club Meetups", coverImageUrl: null },
    ]);

    render(<ClubAlbumTab {...baseProps} canManage />);

    await screen.findByAltText("Chess Tournaments album cover");
    for (const title of ["Chess Tournaments", "Chess Leagues", "Chess Club Meetups"]) {
      expect(screen.getByRole("button", { name: `Edit ${title}` })).toBeTruthy();
      expect(screen.getByRole("button", { name: `Delete ${title}` })).toBeTruthy();
    }
  });

  it("keeps a safe public empty state without exposing owner controls if the album service returns no records", async () => {
    render(<ClubAlbumTab {...baseProps} />);

    expect(await screen.findByText("No albums yet")).toBeTruthy();
    expect(screen.getByText("Event photos and club memories will appear here when the club shares them.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create album" })).toBeNull();
  });

  it("renders an actionable error state and retries the public request", async () => {
    api.list.mockRejectedValueOnce(new Error("Album service unavailable")).mockResolvedValueOnce([]);
    render(<ClubAlbumTab {...baseProps} />);

    expect(await screen.findByText("Albums could not be loaded")).toBeTruthy();
    expect(screen.getByText("Album service unavailable")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("No albums yet")).toBeTruthy();
  });

  it("renders one album cover and opens its complete keyboard-navigable photo gallery", async () => {
    api.list.mockResolvedValue([albumWithPhotos()]);
    render(<ClubAlbumTab {...baseProps} />);

    expect((await screen.findAllByText("Championship Night")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Club photo grid")).toBeTruthy();
    expect(screen.getAllByText("6 photos").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: "Open Championship Night album" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Open Championship Night album" }));
    expect(await screen.findByText("1 of 6")).toBeTruthy();
    const fullscreenViewer = screen.getByTestId("club-album-fullscreen-viewer");
    expect(fullscreenViewer.className).toContain("!inset-0");
    expect(fullscreenViewer.className).toContain("!w-[100dvw]");
    expect(fullscreenViewer.className).toContain("sm:!max-w-none");

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(await screen.findByText("2 of 6")).toBeTruthy();
    expect(within(screen.getByRole("dialog")).getByAltText("Players at round 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close photo viewer" }));
    await waitFor(() => expect(screen.queryByText("2 of 6")).toBeNull());
  });

  it("persists photo-specific likes and comments through the social viewer rail", async () => {
    const album = albumWithPhotos(2);
    api.list.mockResolvedValue([album]);
    api.toggleLike.mockResolvedValue({ liked: true, likeCount: 1 });
    api.createComment.mockResolvedValue({
      id: "comment-1",
      photoId: "photo-1",
      authorUserId: "viewer-1",
      authorDisplayName: "Member",
      authorAvatarUrl: null,
      body: "Great final round.",
      createdAt: "2026-08-24T20:00:00.000Z",
    });
    api.deleteComment.mockResolvedValue(undefined);

    render(<ClubAlbumTab {...baseProps} canManage canInteract viewerUser={{ id: "viewer-1", isGuest: false }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Open Championship Night album" }));

    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByLabelText("Photo interactions")).toBeTruthy();
    fireEvent.click(within(viewer).getByRole("button", { name: "Like this photo" }));
    await waitFor(() => expect(api.toggleLike).toHaveBeenCalledWith("club-1", "album-1", "photo-1"));
    expect(within(viewer).getByRole("button", { name: "Unlike this photo" })).toBeTruthy();

    fireEvent.change(within(viewer).getByLabelText("Add a comment"), { target: { value: "Great final round." } });
    fireEvent.click(within(viewer).getByRole("button", { name: "Post comment" }));
    await waitFor(() => expect(api.createComment).toHaveBeenCalledWith("club-1", "album-1", "photo-1", "Great final round."));
    expect(await within(viewer).findByText("Great final round.")).toBeTruthy();

    fireEvent.click(within(viewer).getByRole("button", { name: "Next photo" }));
    expect(await within(viewer).findByText("0 comments")).toBeTruthy();
    fireEvent.click(within(viewer).getByRole("button", { name: "Previous photo" }));
    expect(await within(viewer).findByText("1 comment")).toBeTruthy();

    fireEvent.click(within(viewer).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(api.deleteComment).toHaveBeenCalledWith("club-1", "album-1", "photo-1", "comment-1"));
    expect(await within(viewer).findByText("No comments yet. Start a conversation about this moment.")).toBeTruthy();
  });

  it("shows owner creation controls and an accessible album editor", async () => {
    render(<ClubAlbumTab {...baseProps} canManage />);

    const [createButton] = await screen.findAllByRole("button", { name: "Create album" });
    fireEvent.click(createButton);

    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Create album" })).toBeTruthy();
    expect(screen.getByLabelText("Album title")).toBeTruthy();
    expect(screen.getByLabelText(/Event date/)).toBeTruthy();
    expect(screen.getByLabelText(/Album caption/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Publish album" })).toBeTruthy();
  });

  it("renders the supplied Club Photos cover as a manageable default album card", async () => {
    api.list.mockResolvedValue([{ ...albumWithPhotos(0), title: "Club Photos", coverImageUrl: "/manus-storage/club-photos-default-cover_8e826089.jpg" }]);
    render(<ClubAlbumTab {...baseProps} canManage />);

    expect(await screen.findByAltText("Club Photos album cover")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit Club Photos" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete Club Photos" })).toBeTruthy();
  });

  it.each([375, 1440])("renders album covers rather than leaking every uploaded photo into the public grid at a %ipx viewport", async (width) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    window.dispatchEvent(new Event("resize"));
    api.list.mockResolvedValue([albumWithPhotos(3)]);

    render(<ClubAlbumTab {...baseProps} />);

    expect(await screen.findByRole("region", { name: "Albums" })).toBeTruthy();
    expect(screen.getByLabelText("Club photo grid")).toBeTruthy();
    expect(screen.getAllByText("Championship Night")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Open Championship Night album" })).toHaveLength(1);
    expect(screen.getAllByText("3 photos").length).toBeGreaterThan(0);
  });
});

describe("prepareClubAlbumPhoto behavior", () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const OriginalImage = globalThis.Image;

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    globalThis.Image = OriginalImage;
  });

  it("resizes oversized source photos and converts them to an upload-safe WebP payload", async () => {
    URL.createObjectURL = vi.fn(() => "blob:test-photo");
    URL.revokeObjectURL = vi.fn();
    const drawImage = vi.fn();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage } as unknown as CanvasRenderingContext2D));
    HTMLCanvasElement.prototype.toBlob = vi.fn((callback, type) => callback(new Blob(["optimized"], { type: type ?? "image/webp" })));

    class TestImage {
      naturalWidth = 4096;
      naturalHeight = 2048;
      onload: null | (() => void) = null;
      onerror: null | (() => void) = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.Image = TestImage as unknown as typeof Image;

    const prepared = await prepareClubAlbumPhoto(new File(["source"], "final-round.jpg", { type: "image/jpeg", lastModified: 1 }));

    expect(prepared.width).toBe(2048);
    expect(prepared.height).toBe(1024);
    expect(prepared.caption).toBe("final round");
    expect(prepared.dataUrl).toMatch(/^data:image\/webp;base64,/);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2048, 1024);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test-photo");
  });

  it("rejects unsupported image formats before decoding", async () => {
    const file = new File(["gif"], "animated.gif", { type: "image/gif" });
    await expect(prepareClubAlbumPhoto(file)).rejects.toThrow("not a supported JPEG, PNG, or WebP image");
  });
});
