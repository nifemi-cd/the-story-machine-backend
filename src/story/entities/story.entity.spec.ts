import { model, Types } from 'mongoose';
import { Story, StorySchema } from './story.entity.js';

describe('StorySchema', () => {
  it('starts as an empty draft with zero counts', () => {
    const StoryModel = model(Story.name, StorySchema);
    const story = new StoryModel({
      authorId: new Types.ObjectId(),
      title: 'The Lighthouse Keeper',
    });

    const json = JSON.parse(JSON.stringify(story)) as Record<string, unknown>;

    expect(json).toMatchObject({
      status: 'draft',
      description: '',
      draftUrl: null,
      publishedAt: null,
      chapterOrder: [],
      characters: [],
      likeCount: 0,
      commentCount: 0,
      readCount: 0,
    });
    expect(json).not.toHaveProperty('__v');
  });

  it('keeps asset names for cleanup but leaves them out of the json', () => {
    const StoryModel = model(Story.name, StorySchema);
    const story = new StoryModel({
      authorId: new Types.ObjectId(),
      title: 'The Lighthouse Keeper',
      assets: ['story-1/cover.png'],
    });

    expect(story.assets).toEqual(['story-1/cover.png']);
    expect(new StoryModel({ title: 'x' }).assets).toEqual([]);
    expect(JSON.parse(JSON.stringify(story))).not.toHaveProperty('assets');
  });

  it('sends 0 for positions saved as null before pictures could be placed', () => {
    const StoryModel = model(Story.name, StorySchema);
    // how emotions were saved before, hydrate skips defaults for set fields
    const story = StoryModel.hydrate({
      _id: new Types.ObjectId(),
      title: 'Old',
      characters: [
        {
          name: 'Dave',
          emotions: [
            { emotion: 'default', portrait_x: null, portrait_y: null },
          ],
        },
      ],
    });

    expect(JSON.parse(JSON.stringify(story)).characters[0].emotions).toEqual([
      {
        emotion: 'default',
        image: null,
        portrait_x: 0,
        portrait_y: 0,
        zoom: 100,
      },
    ]);
  });

  it('stores characters without sub-document ids', () => {
    const StoryModel = model(Story.name, StorySchema);
    const story = new StoryModel({
      authorId: new Types.ObjectId(),
      title: 'The Lighthouse Keeper',
      characters: [{ name: 'Dave', emotions: [{ emotion: 'default' }] }],
    });

    expect(JSON.parse(JSON.stringify(story)).characters).toStrictEqual([
      {
        name: 'Dave',
        description: null,
        emotions: [
          {
            emotion: 'default',
            image: null,
            portrait_x: 0,
            portrait_y: 0,
            zoom: 100,
          },
        ],
      },
    ]);
  });
});
